// The server schedule, which /vm/station adds: the original ran around the clock. Admins with SERVER rights set the
// weekly hours the server is open, in their own time zone. Outside them only admins can connect and no round starts.
// A round still going at closing time gets the emergency shuttle, which can't be recalled; if the shuttle can't come,
// the station's self-destruct is armed for 15 minutes and can't be stopped. Players hear when it closes, when this is
// the last round before it does, and when it opens again, each in their own browser's time zone.
import fs from "node:fs";
import path from "node:path";
import { ChatType, type ServerScheduleInfo, type ServerScheduleWindow } from "@vmstation/shared";
import { DATA } from "../config";
import { Subsystem, Master } from "../controllers/master";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { messageAdmins } from "./announce";
import { isStationLevel } from "./levels";
import { SSticker } from "./ticker";
import { SSshuttle } from "./shuttle/emergency";
import { ShuttleMode } from "./shuttle/shuttle";
import type { SelfDestructTerminal } from "./antag/nukeops";

/** Where the schedule is kept between rounds */
const FILE_SCHEDULE = path.join(DATA, "runtime/ServerSchedule.json");
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MINUTES_PER_DAY = 24 * 60;
/** The days the schedule looks ahead for the next opening */
const LOOKAHEAD_DAYS = 14;
/** The most opening times a schedule can have */
const MAX_WINDOWS = 64;
/** A round with closing time this close is the last before the server shuts down */
const LAST_ROUND_WINDOW_MS = 2 * 60 * MINUTE_MS;
/** The minutes before closing time when everyone is warned */
const CLOSING_WARNINGS_MINUTES: readonly number[] = [60, 30, 15, 5, 1];
/** How long the self-destruct counts down when the shuttle can't come, in seconds */
export const CLOSING_NUKE_SECONDS = 15 * 60;
/** How long past the self-destruct's countdown the round may run before it's ended anyway (deciseconds) */
const CLOSING_GRACE_DS = 600;
/** The next openings the menu screens list */
const UPCOMING_SHOWN = 7;

interface ScheduleData {
  enabled: boolean;
  /** The IANA time zone the opening times are in, the browser's of the admin who set them */
  timezone: string;
  windows: ServerScheduleWindow[];
}

/** An opening, in epoch milliseconds */
interface Interval {
  start: number;
  end: number;
}

let schedule: ScheduleData = { enabled: false, timezone: "UTC", windows: [] };

/** A time zone Intl knows */
export function validTimezone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Checks an opening time sent by a client */
function validWindow(w: unknown): w is ServerScheduleWindow {
  if (!w || typeof w !== "object") return false;
  const { day, open, close } = w as Record<string, unknown>;
  const inRange = (n: unknown, max: number) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < max;
  return inRange(day, 7) && inRange(open, MINUTES_PER_DAY) && inRange(close, MINUTES_PER_DAY);
}

function loadSchedule() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE_SCHEDULE, "utf8")) as Partial<ScheduleData>;
    schedule = {
      enabled: raw.enabled === true,
      timezone: validTimezone(raw.timezone) ? raw.timezone : "UTC",
      windows: Array.isArray(raw.windows) ? raw.windows.filter(validWindow).slice(0, MAX_WINDOWS) : [],
    };
  } catch {
    // No schedule yet: open around the clock
  }
}
loadSchedule();

function saveSchedule() {
  fs.mkdirSync(path.dirname(FILE_SCHEDULE), { recursive: true });
  fs.writeFileSync(FILE_SCHEDULE, JSON.stringify(schedule, null, 2));
}

// ---- time zones ----

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function zonedParts(tz: string, t: number): ZonedParts {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    formatters.set(tz, f);
  }
  const out: Record<string, number> = {};
  for (const p of f.formatToParts(t)) if (p.type !== "literal") out[p.type] = Number(p.value);
  return out as unknown as ZonedParts;
}

/** How far the zone's clocks are ahead of UTC at a moment, in milliseconds */
function zoneOffset(tz: string, t: number): number {
  const p = zonedParts(tz, t);
  const whole = t - (((t % 1000) + 1000) % 1000);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - whole;
}

/** The moment a zone's clocks read a time on a date (minutes past its midnight, which may run into the next days) */
function zonedTime(tz: string, year: number, month: number, day: number, minutes: number): number {
  const wall = Date.UTC(year, month - 1, day, 0, minutes);
  const first = wall - zoneOffset(tz, wall);
  return wall - zoneOffset(tz, first);
}

// ---- openings ----

let cachedFrom = -1;
let cachedIntervals: Interval[] = [];

/** Every opening from yesterday to two weeks ahead, overlapping ones merged */
function intervals(now: number): Interval[] {
  const minute = Math.floor(now / MINUTE_MS);
  if (minute === cachedFrom) return cachedIntervals;
  const tz = schedule.timezone;
  const today = zonedParts(tz, now);
  const list: Interval[] = [];
  for (let k = -1; k <= LOOKAHEAD_DAYS; k++) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + k));
    const y = date.getUTCFullYear();
    const m = date.getUTCMonth() + 1;
    const d = date.getUTCDate();
    for (const w of schedule.windows) {
      if (w.day !== date.getUTCDay()) continue;
      // Closing at or before opening runs past midnight; the same time is the whole day
      const close = w.close <= w.open ? w.close + MINUTES_PER_DAY : w.close;
      list.push({ start: zonedTime(tz, y, m, d, w.open), end: zonedTime(tz, y, m, d, close) });
    }
  }
  list.sort((a, b) => a.start - b.start);
  const merged: Interval[] = [];
  for (const i of list) {
    const last = merged[merged.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else merged.push({ ...i });
  }
  cachedFrom = minute;
  cachedIntervals = merged;
  return merged;
}

/** Is the server open to everyone now */
export function serverOpen(now = Date.now()): boolean {
  if (!schedule.enabled) return true;
  return intervals(now).some((i) => i.start <= now && now < i.end);
}

/** When the opening the server is in ends, null when closed or unscheduled */
export function closesAt(now = Date.now()): number | null {
  if (!schedule.enabled) return null;
  return intervals(now).find((i) => i.start <= now && now < i.end)?.end ?? null;
}

/** When the server next opens, null when open, unscheduled, or with no opening in the next two weeks */
export function opensAt(now = Date.now()): number | null {
  if (!schedule.enabled || serverOpen(now)) return null;
  return intervals(now).find((i) => i.start > now)?.start ?? null;
}

/** Is a round now the last before the server shuts down */
export function lastRound(now = Date.now()): boolean {
  if (!schedule.enabled) return false;
  const close = closesAt(now);
  return close === null || close - now <= LAST_ROUND_WINDOW_MS;
}

/** What the sign-in page and the lobby show */
export function scheduleInfo(now = Date.now()): ServerScheduleInfo {
  if (!schedule.enabled) return { enabled: false, open: true };
  return {
    enabled: true,
    open: serverOpen(now),
    closesAt: closesAt(now) ?? undefined,
    opensAt: opensAt(now) ?? undefined,
    lastRound: lastRound(now),
    upcoming: intervals(now).filter((i) => i.end > now).slice(0, UPCOMING_SHOWN).map((i) => [i.start, i.end]),
  };
}

/** What the admins' editor shows */
export function scheduleSettings(): ScheduleData {
  return { enabled: schedule.enabled, timezone: schedule.timezone, windows: schedule.windows.map((w) => ({ ...w })) };
}

/** An admin's new schedule. Returns why it was refused, or null */
export function setSchedule(by: Player, data: unknown): string | null {
  if (!data || typeof data !== "object") return "No schedule given.";
  const { enabled, timezone, windows } = data as Record<string, unknown>;
  if (!validTimezone(timezone)) return "Unknown time zone.";
  if (!Array.isArray(windows) || windows.length > MAX_WINDOWS || !windows.every(validWindow)) return "Bad opening times.";
  schedule = { enabled: enabled === true, timezone, windows: windows.map((w) => ({ day: w.day, open: w.open, close: w.close })) };
  cachedFrom = -1;
  saveSchedule();
  const summary = schedule.enabled ? `${schedule.windows.length} opening time(s) in ${schedule.timezone}` : "off (open around the clock)";
  log(LogCategory.Admin, `${by.userkey} set the server schedule: ${summary}`);
  messageAdmins(`${by.userkey} set the server schedule: ${summary}.`);
  SSschedule.resync();
  SSticker.broadcastLobby();
  return null;
}

// ---- telling players ----

/** A moment in the player's own time zone, from their browser */
export function formatFor(p: Player, t: number): string {
  return new Date(t).toLocaleString("en-US", {
    timeZone: p.timezone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
}

/** "It will be playable again on ..." */
function reopening(p: Player, after: number): string {
  const next = intervals(after).find((i) => i.start >= after)?.start;
  return next === undefined ? "It has no opening times scheduled yet." : `It will be playable again on ${formatFor(p, next)}.`;
}

function notice(text: string) {
  return `<span class='boldannounce'>Server Notice: ${text}</span>`;
}

function tellEveryone(make: (p: Player) => string) {
  for (const p of world.players) if (p.connected) p.toChat(notice(make(p)), ChatType.Info);
}

/** What a player hears on joining the lobby */
export function scheduleLoginNotice(p: Player): void {
  if (!schedule.enabled) return;
  const now = Date.now();
  const close = closesAt(now);
  if (close === null) {
    // A round running past closing time is the last until it opens again
    const overrun = SSticker.phase === "playing" ? " This round is its last." : "";
    p.toChat(notice(`The server is closed.${overrun} ${reopening(p, now)}`));
    return;
  }
  const last = lastRound(now) ? ` This is the last round before the server shuts down. ${reopening(p, close)}` : "";
  p.toChat(notice(`The server is open until ${formatFor(p, close)}.${last}`));
}

/** The minutes left, said for a warning */
const minutesText = (m: number) => (m === 1 ? "1 minute" : `${m} minutes`);

// ---- closing time ----

/**
 * Watches the clock: warns before closing, sees the round off once closing time has passed, and says when the
 * server opens again
 */
export class ScheduleSubsystem extends Subsystem {
  name = "Server Schedule";
  // once a second
  override wait = 10;
  private wasOpen = true;
  /** The closing time whose warnings have gone out, and which */
  private warnedFor = 0;
  private warned = new Set<number>();
  /** The round started while the server was open, so closing time ends it (an admin's round after hours isn't) */
  private roundStartedOpen = false;
  /** The round's closing has been dealt with: the shuttle called, or the self-destruct armed */
  private closingShuttle = false;
  private closingNuke: SelfDestructTerminal | null = null;
  /** The world.time the round is ended at if the self-destruct hasn't done it */
  private closingDeadline: number | null = null;

  override init() {
    this.wasOpen = serverOpen();
    SSticker.scheduleHold = () => !serverOpen();
    SSticker.scheduleInfo = () => (schedule.enabled ? scheduleInfo() : undefined);
    SSticker.scheduleLoginNotice = scheduleLoginNotice;
    world.events.on("roundStart", () => {
      this.roundStartedOpen = serverOpen();
      if (this.roundStartedOpen && lastRound()) {
        const close = closesAt();
        if (close !== null) tellEveryone((p) => `This is the last round before the server shuts down at ${formatFor(p, close)}. ${reopening(p, close)}`);
      }
    });
  }

  /** The schedule changed: start over on the warnings */
  resync() {
    this.warned.clear();
    this.warnedFor = 0;
    const open = serverOpen();
    if (open !== this.wasOpen) this.transition(open);
  }

  override fire() {
    const now = Date.now();
    const open = serverOpen(now);
    if (open !== this.wasOpen) this.transition(open);
    if (open) this.warn(now);
    else if (this.roundStartedOpen && SSticker.phase === "playing") this.enforceClosing();
  }

  private transition(open: boolean) {
    this.wasOpen = open;
    if (open) {
      log(LogCategory.Game, "The server opened on schedule.");
      tellEveryone(() => "The server is open.");
    } else {
      log(LogCategory.Game, "The server closed on schedule.");
      const now = Date.now();
      if (SSticker.phase === "playing" && this.roundStartedOpen) tellEveryone((p) => `The server is closing. This round is its last. ${reopening(p, now)}`);
      else tellEveryone((p) => `The server is closed. No new round will start. ${reopening(p, now)}`);
    }
    SSticker.broadcastLobby();
  }

  private warn(now: number) {
    const close = closesAt(now);
    if (close === null) return;
    if (close !== this.warnedFor) {
      this.warnedFor = close;
      this.warned.clear();
      // Warnings already past when the schedule was set or the server booted aren't sent late
      for (const m of CLOSING_WARNINGS_MINUTES) if (close - now < m * MINUTE_MS) this.warned.add(m);
    }
    for (const m of CLOSING_WARNINGS_MINUTES) {
      if (this.warned.has(m) || close - now > m * MINUTE_MS) continue;
      this.warned.add(m);
      const playing = SSticker.phase === "playing";
      tellEveryone((p) => playing
        ? `The server closes in ${minutesText(m)}. When it does, the emergency shuttle will be called and can't be recalled. This is the last round before the server shuts down. ${reopening(p, close)}`
        : `The server closes in ${minutesText(m)}. No round will start after that. ${reopening(p, close)}`);
    }
  }

  /** Past closing time: the shuttle, unrecallable, or failing that the self-destruct */
  private enforceClosing() {
    if (this.closingDeadline !== null && world.time >= this.closingDeadline && !SSticker.forceEnding) {
      log(LogCategory.Game, "The server's closing time ended the round.");
      SSticker.forceEnding = true;
      return;
    }
    if (this.closingNuke || this.closingDeadline !== null) return;
    switch (SSshuttle.mode) {
      // On its way out, or already gone
      case ShuttleMode.Docked:
      case ShuttleMode.Igniting:
      case ShuttleMode.Escape:
      case ShuttleMode.Endgame:
        return;
      case ShuttleMode.Call:
        if (!SSshuttle.emergency) break;
        SSshuttle.emergencyNoRecall = true;
        this.announceShuttle();
        return;
      case ShuttleMode.Idle:
      case ShuttleMode.Recall:
        if (!SSshuttle.emergency) break;
        SSshuttle.request(null, "", false);
        SSshuttle.emergencyNoRecall = true;
        this.announceShuttle();
        return;
    }
    this.armSelfDestruct();
  }

  private announceShuttle() {
    if (this.closingShuttle) return;
    this.closingShuttle = true;
    log(LogCategory.Shuttle, "The server's closing time called the emergency shuttle, which can't be recalled.");
    tellEveryone(() => "Closing time: the emergency shuttle has been called and can't be recalled.");
  }

  /** The shuttle can't come: the station's self-destruct, armed for good */
  private armSelfDestruct() {
    const nuke = [...world.atoms.values()].find((a): a is SelfDestructTerminal => a.isType("/obj/machinery/nuclearbomb/selfdestruct") && !a.destroyed && isStationLevel(a.getTurf()?.z ?? 0));
    const minutes = minutesText(CLOSING_NUKE_SECONDS / 60);
    this.closingDeadline = world.time + CLOSING_NUKE_SECONDS * 10 + CLOSING_GRACE_DS;
    if (!nuke) {
      log(LogCategory.Game, "The server's closing time found no shuttle and no self-destruct: the round ends in 15 minutes.");
      tellEveryone(() => `Closing time: the emergency shuttle can't come. The round ends in ${minutes}.`);
      return;
    }
    this.closingNuke = nuke;
    nuke.armLocked(CLOSING_NUKE_SECONDS);
    log(LogCategory.Game, "The server's closing time armed the self-destruct, as the emergency shuttle can't come.");
    tellEveryone(() => `Closing time: the emergency shuttle can't come, so the station's self-destruct has been armed. It goes off in ${minutes} and can't be disarmed.`);
  }
}

export const SSschedule = Master.add(new ScheduleSubsystem());
