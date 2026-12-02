// SSticker. The round lifecycle: lobby countdown -> setup -> playing -> round end -> reboot
import { stationName } from "./station_name";
import { S2C, type LobbyPacket, ChatType } from "@vmstation/shared";
import { cluwnify } from "./cluwne";
import { Subsystem, Master } from "../controllers/master";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import { settings } from "../config";
import { log, info, setRoundLog, LogCategory } from "../log";
import type { Player } from "../net/player";
import { divideOccupations, JOBS, jobList, jobAvailableTo, spawnPointFor, equipForJob, resetJobs } from "./jobs";
import { Human } from "./mobs/human";
import { makeObserver } from "./mobs/observer";
import { applyPrefsToHuman } from "./preferences";
import { pick, timeText } from "./util";
import { stringsFile } from "./strings";
import { modes, type GameMode, pickMode } from "./gamemodes/modes";
import { db } from "../database/db";
import { antagReport } from "./antag/antag";
import { spawnSilicon } from "./mobs/silicon";
import { Stat } from "../engine/mob";
import { deadchatBroadcast } from "./speech";

export type Phase = "lobby" | "setup" | "playing" | "ending";

class TickerSubsystem extends Subsystem {
  override name = "ticker";
  override wait = 10;
  override priority = 10;
  phase: Phase = "lobby";
  /** ms when the round starts (lobby) */
  startAt = 0;
  roundId = 0;
  roundStartedAt = 0;
  mode: GameMode | null = null;
  /** What admins forced, or "secret" */
  modeChoice = "secret";
  delayed = false;
  /** The title screen image url (admins can swap it) */
  titleScreen: string | null = null;
  tip = "";
  endedAt = 0;
  rebootAt = 0;
  manifest: { name: string; job: string; department: string }[] = [];

  override init() {
    this.startAt = Date.now() + settings.server.lobbyCountdownSeconds * 1000;
    this.tip = randomTip();
  }

  override fire() {
    const now = Date.now();
    switch (this.phase) {
      case "lobby":
        if (!this.delayed && now >= this.startAt) this.setupRound();
        this.broadcastLobby();
        break;
      case "playing":
        this.mode?.process?.();
        if (this.mode?.checkFinished?.()) this.endRound(this.mode.finishedReason ?? "The round has ended.");
        if (world.tick % 200 === 0) this.broadcastLobby();
        break;
      case "ending":
        if (now >= this.rebootAt && !this.delayed) reboot("Round ended");
        break;
    }
  }

  lobbyPacket(p: Player): LobbyPacket {
    return {
      phase: this.phase,
      timeLeft: this.phase === "lobby" ? Math.max(0, Math.round((this.startAt - Date.now()) / 1000)) : 0,
      players: [...world.players].filter((x) => x.connected).length,
      ready: p.ready,
      readyState: p.ready ? "ready" : p.readyObserve ? "observe" : "notready",
      lateJoin: this.phase === "playing" ? lateJoinData(p, this.roundStartedAt) : undefined,
      roundId: this.roundId,
      map: world.levelsWithTrait("station")[0]?.name ?? "?",
      mode: this.phase === "lobby" ? "secret" : this.mode?.publicName ?? "secret",
      titleScreen: this.titleScreen ?? undefined,
      canJoinLate: this.phase === "playing",
      jobs: this.phase === "playing"
        ? jobList().filter((j) => !j.silicon || j.title === "Cyborg").map((j) => ({
            id: j.title, title: j.title, slots: j.totalPositions, filled: j.currentPositions, department: j.department, banned: jobAvailableTo(j, p) ?? undefined,
          }))
        : undefined,
    };
  }

  broadcastLobby() {
    for (const p of world.players) if (p.inLobby && p.connected) p.send(S2C.lobby, this.lobbyPacket(p));
  }

  async setupRound() {
    this.phase = "setup";
    this.roundId = (await db.newRound()) || this.roundId + 1;
    setRoundLog(this.roundId);
    // players who chose Observe in the lobby become observers as the round starts
    for (const p of [...world.players]) if (p.inLobby && p.readyObserve && p.connected) {
      p.readyObserve = false;
      this.observe(p);
    }
    const ready = [...world.players].filter((p) => p.inLobby && p.ready && p.connected);
    this.mode = pickMode(this.modeChoice, ready.length);
    info(`setting up round ${this.roundId} with ${ready.length} ready players, mode ${this.mode.name}`);
    log(LogCategory.Game, `round ${this.roundId} starting, mode ${this.mode.name}`);
    world.broadcast(`<span class='boldnotice'>Starting game...</span>`);
    const jobs = divideOccupations(ready);
    for (const [p, title] of jobs) this.spawnCrew(p, title, false);
    for (const p of ready) if (!jobs.has(p)) p.toChat("<span class='warning'>You couldn't get any of your preferred jobs, so you're staying in the lobby.</span>");
    this.mode.postSetup?.([...jobs.keys()]);
    this.phase = "playing";
    this.roundStartedAt = Date.now();
    world.events.emit("roundStart");
    world.broadcast(`<span class='boldnotice'><font size=3>Welcome to ${escapeHtml(stationName())}, enjoy your stay!</font></span>`);
    this.mode.announce?.();
    this.broadcastLobby();
  }

  /** spawn a player as a crewmember. Used at roundstart and for latejoin */
  spawnCrew(p: Player, title: string, latejoin: boolean): Human | null {
    const job = JOBS.get(title);
    if (!job) return null;
    // cluwne banned folks always come in on the arrivals shuttle, whatever job they rolled
    const cluwne = p.cluwneUntil > Date.now();
    const t = cluwne ? spawnPointFor(title, true) : spawnPointFor(title, latejoin);
    if (job.silicon && !cluwne) {
      if (!t) return null;
      // special_check_latejoin(): an AI joining late needs a networked core to download into
      if (latejoin && title === "AI" && !aiLatejoinPossible()) return null;
      p.inLobby = false;
      p.ready = false;
      const s = spawnSilicon(p, title, t);
      if (latejoin && title === "AI") world.events.emit("aiLatejoined", s);
      job.currentPositions += latejoin ? 1 : 0;
      this.manifest.push({ name: p.mob?.name ?? title, job: title, department: job.department });
      p.send(S2C.lobby, this.lobbyPacket(p));
      return null;
    }
    if (!t) return null;
    const h = world.spawn<Human>("/mob/living/carbon/human", t);
    applyPrefsToHuman(h, p);
    p.inLobby = false;
    p.ready = false;
    p.setMob(h);
    if (p.cluwneUntil > Date.now()) {
      // cluwne banned. No job for you. Only honk
      cluwnify(h, p);
    } else {
      equipForJob(h, job, p);
      if (latejoin) job.currentPositions++;
    }
    h.updateName();
    this.manifest.push({ name: h.realName, job: title, department: job.department });
    p.toChat(`<b>You are the ${escapeHtml(title)}.</b><br><b>As the ${escapeHtml(title)} you answer directly to ${escapeHtml(job.supervisors)}. Special circumstances may change this.</b>`);
    if (latejoin) {
      world.events.emit("latejoin", h, job);
      // QueueAnnounce(): held until the arrivals shuttle docks (shuttle/arrivals.ts)
      world.events.emit("queueArrivalAnnounce", h, title, job.isHead);
    }
    p.send(S2C.lobby, this.lobbyPacket(p));
    return h;
  }

  joinLate(p: Player, title: string) {
    if (this.phase !== "playing") {
      p.toChat("<span class='warning'>The round hasn't started yet!</span>");
      return;
    }
    if (!p.inLobby) return;
    const job = JOBS.get(title);
    if (!job) return;
    const why = jobAvailableTo(job, p);
    if (why) {
      p.toChat(`<span class='warning'>You can't join as ${escapeHtml(title)}: ${escapeHtml(why)}</span>`);
      return;
    }
    if (job.totalPositions >= 0 && job.currentPositions >= job.totalPositions) {
      p.toChat(`<span class='warning'>${escapeHtml(title)} is full!</span>`);
      return;
    }
    const crew = this.spawnCrew(p, title, true);
    if (crew) deadchatBroadcast(` (${title}) has arrived on the station at ${crew.getTurf()?.area.name ?? "?"}.`, crew.realName, { follow: crew, type: "arrivalrattle" });
  }

  observe(p: Player) {
    if (!p.inLobby) return;
    p.toChat("<span class='notice'>Now teleporting.</span>");
    makeObserver(p);
    p.inLobby = false;
  }

  endRound(reason: string) {
    if (this.phase === "ending") return;
    this.phase = "ending";
    this.endedAt = Date.now();
    this.rebootAt = Date.now() + 60_000;
    log(LogCategory.Game, `round ${this.roundId} ended: ${reason}`);
    world.events.emit("roundEnd");
    const report = this.roundEndReport(reason);
    world.broadcast(report, ChatType.RoundEnd);
    for (const p of world.players) p.openWindow({ id: "roundend", kind: "html", title: "Round End Report", width: 600, height: 600, data: { html: report } });
    world.broadcast(`<span class='boldannounce'>Rebooting World in 60 seconds. Thanks for playing!</span>`);
    db.endRound(this.roundId).catch(() => {});
  }

  roundEndReport(reason: string) {
    const lines = [`<div class='roundend'><h2>The round has ended.</h2><p>${escapeHtml(reason)}</p>`];
    lines.push(`<p>Round duration: ${timeText(Date.now() - this.roundStartedAt)}</p>`);
    let alive = 0, dead = 0;
    for (const m of world.mobs) if (m instanceof Human && m.ckey) m.stat === Stat.Dead ? dead++ : alive++;
    lines.push(`<p>Survivors: ${alive}, Casualties: ${dead}</p>`);
    if (this.mode) lines.push(this.mode.report?.() ?? "");
    lines.push(antagReport());
    // Other parts of the round add their sections (medal commendations, ...)
    const extra: string[] = [];
    world.events.emit("roundEndReport", extra);
    if (extra.length) lines.push(`<p>${extra.join("<br>")}</p>`);
    lines.push("</div>");
    return lines.join("");
  }

  statLines(): [string, string][] {
    const out: [string, string][] = [];
    out.push(["Map", world.levelsWithTrait("station")[0]?.name ?? "?"]);
    out.push(["Round ID", String(this.roundId || "N/A")]);
    if (this.phase === "lobby") out.push(["Time To Start", this.delayed ? "DELAYED" : `${Math.max(0, Math.round((this.startAt - Date.now()) / 1000))}s`]);
    if (this.phase === "playing") out.push(["Round Time", timeText(Date.now() - this.roundStartedAt)]);
    return out;
  }
}

export const SSticker = Master.add(new TickerSubsystem());

export function randomTip() {
  const tips = [...stringsFile("tips.txt"), ...stringsFile("sillytips.txt"), ...stringsFile("../vm/tips.txt")];
  return tips.length ? pick(tips) : "Robust.";
}

/** "reboot the world". the run script restarts us when we exit with code 77 */
export function reboot(reason: string) {
  log(LogCategory.Game, `rebooting: ${reason}`);
  world.broadcast(`<span class='boldannounce'>Rebooting world...</span>`);
  // SSticker/Shutdown(): a jingle as the world goes down (round_end_sound, or one of these)
  const jingle = pick(["newroundsexy", "apcdestroyed", "bangindonk", "leavingtg", "its_only_game", "yeehaw", "disappointed", "scrunglartiy"]);
  for (const p of world.players) p.sendSound({ file: `sound/roundend/${jingle}`, volume: 100 });
  for (const p of world.players) p.send(S2C.kicked, { reason: "reboot", reconnect: true });
  setTimeout(() => process.exit(77), 1500);
}

void modes;
void resetJobs;

// LateChoices(): command, engineering, supply, silicon, service, medical, science, security, each
// coloured like the first job in it (the department head), listing only the jobs this player can take
const LATE_ORDER: [string, string[]][] = [
  ["Command", ["Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer"]],
  ["Engineering", ["Chief Engineer", "Station Engineer", "Atmospheric Technician"]],
  ["Supply", ["Head of Personnel", "Quartermaster", "Cargo Technician", "Shaft Miner"]],
  ["Silicon", ["AI", "Cyborg"]],
  ["Service", ["Head of Personnel", "Bartender", "Botanist", "Cook", "Janitor", "Curator", "Lawyer", "Chaplain", "Clown", "Mime", "Assistant"]],
  ["Medical", ["Chief Medical Officer", "Medical Doctor", "Geneticist", "Virologist", "Chemist"]],
  ["Science", ["Research Director", "Scientist", "Roboticist"]],
  ["Security", ["Head of Security", "Warden", "Detective", "Security Officer"]],
];
/** The AI job's special_check_latejoin(), answered by the networked AI cores (silicon/aicore.ts) */
function aiLatejoinPossible() {
  const out = { available: false };
  world.events.emit("aiLatejoinCheck", out);
  return out.available;
}

function lateJoinData(p: Player, startedAt: number): LobbyPacket["lateJoin"] {
  const sh = SSshuttleRef();
  const notice = sh?.mode === "escape" || sh?.mode === "endgame" ? "The station has been evacuated."
    : sh?.mode === "called" && !sh.canRecall ? "The station is currently undergoing evacuation procedures." : null;
  return {
    roundDuration: timeText(Date.now() - startedAt),
    notice,
    categories: LATE_ORDER.map(([name, titles]) => ({
      name,
      color: JOBS.get(titles[0])?.selectionColor ?? "#ffffff",
      jobs: titles.map((t) => JOBS.get(t)).filter((j): j is NonNullable<typeof j> => !!j && !jobAvailableTo(j, p) && (j.totalPositions < 0 || j.currentPositions < j.totalPositions) && (j.title !== "AI" || aiLatejoinPossible()))
        .map((j) => ({ title: j.title, filled: j.currentPositions, command: LATE_ORDER[0][1].includes(j.title) })),
    })),
  };
}
let shuttleMod: { SSshuttle: { mode: string; canRecall: boolean } } | null = null;
void import("./shuttle/emergency").then((m) => (shuttleMod = m as unknown as typeof shuttleMod));
function SSshuttleRef() {
  return shuttleMod?.SSshuttle ?? null;
}
