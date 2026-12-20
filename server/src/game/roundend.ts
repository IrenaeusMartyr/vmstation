// The round end (__HELPERS/roundend.dm): declare_completion() and what it gathers. The round end feedback (who
// escaped, who was abandoned, the station's integrity) written to the round's log folder, the antagonist and nuclear
// disk records, the newscaster archive, and the report every client sees: their personal result and the survivor
// statistics, then the common part (the mode's special report, the AI laws, the antagonists, medals and station
// goals). Each client keeps the last report they saw for the "Your Last Round" verb.
import fs from "node:fs";
import path from "node:path";
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import { Stat } from "../engine/mob";
import { resolvedVars } from "../engine/typetree";
import type { Player } from "../net/player";
import { DATA } from "../config";
import { log, LogCategory, roundLogDir } from "../log";
import { ChatType } from "@vmstation/shared";
import { SSticker } from "./ticker";
import { SSshuttle, ShuttleMode } from "./shuttle/emergency";
import { onSyndieBase } from "./levels";
import { onCentCom } from "./shuttle/emergency";
import { Living } from "./mobs/living";
import { Human } from "./mobs/human";
import { Observer } from "./mobs/observer";
import { AI, Cyborg, Silicon } from "./mobs/silicon";
import { allAntags, antagReport } from "./antag/antag";
import { stationIntegrity } from "./station_state";
import { stationGoals } from "./station_goals/goals";
import { commendations } from "./items/uniforms";
import { newsNetwork } from "./machinery/newscaster";
import { stationName } from "./station_name";
import { playTitleMusic } from "./ambience";
import { registerUI } from "./ui";
import { addVerb } from "./verbs";
import { displayTimeText } from "./util";
import { allAntagHuds } from "./antag/antag_hud";
import { SSblackbox, FeedbackType } from "./blackbox";
import { sendNewsReport } from "./news_report";

/** The popcount gather_roundend_feedback() hands to the survivor report */
interface Popcount {
  survivors: number;
  escapees: number;
  shuttleEscapees: number;
  stationIntegrity: number;
}


/** Where each client's last round end report is kept between rounds (roundend_report_file()) */
const REPORT_DIR = path.join(DATA, "runtime", "roundend_reports");
const FOURSPACES = "&nbsp;&nbsp;&nbsp;&nbsp;";

/** GLOB.common_report and GLOB.survivor_report */
let commonReport = "";
let survivorReportText = "";

world.events.on("roundStart", () => {
  commonReport = "";
  survivorReportText = "";
});


/** EMERGENCY_ESCAPED_OR_ENDGAMED */
function stationEvacuated(): boolean {
  return SSshuttle.mode === ShuttleMode.Escape || SSshuttle.mode === ShuttleMode.Endgame;
}

/** Writes a JSON record into this round's log folder */
function writeLogJson(file: string, data: unknown): void {
  const dir = roundLogDir();
  if (!dir) return;
  fs.writeFile(path.join(dir, file), JSON.stringify(data), () => {});
}

type MobRecord = Record<string, unknown>;
type Census = { humans: MobRecord[]; silicons: MobRecord[]; others: MobRecord[]; npcs: Record<string, number> };

/** gather_roundend_feedback(): who escaped and who was abandoned, written out, and the counts for the report */
function gatherRoundendFeedback(): Popcount {
  gatherAntagData();
  recordNukeDiskLocation();
  const fileData: { escapees: Census; abandoned: Census; ghosts: MobRecord[]; "additional data": Record<string, unknown> } = {
    escapees: { humans: [], silicons: [], others: [], npcs: {} },
    abandoned: { humans: [], silicons: [], others: [], npcs: {} },
    ghosts: [],
    "additional data": {},
  };
  let survivors = 0;
  let escapees = 0;
  let shuttleEscapees = 0;
  const shuttleAreas = new Set(SSshuttle.emergency?.turfs().map((T) => T.area) ?? []);
  for (const m of world.mobs) {
    if (m.destroyed) continue;
    let escaped: "escapees" | "abandoned" | "ghosts" | null = null;
    let category: "humans" | "silicons" | "others" | null = null;
    const mobData: MobRecord = {};
    if (m.mind) {
      if (m.stat !== Stat.Dead && !m.isType("/mob/living/brain") && !m.isType("/mob/camera")) survivors++;
      Object.assign(mobData, { name: m.name, userkey: m.mind.userkey?.toLowerCase() ?? null });
      if (m instanceof Observer) {
        escaped = "ghosts";
      } else if (m instanceof Living) {
        Object.assign(mobData, { location: m.getTurf()?.area.name ?? null, health: m.health });
        if (m instanceof Human) {
          category = "humans";
          Object.assign(mobData, { job: m.mind.assignedRole, species: m.species.name });
        } else if (m instanceof Silicon) {
          category = "silicons";
          // The original tags an AI twice over, the second time as a pAI
          if (m instanceof AI) mobData.module = "pAI";
          if (m instanceof Cyborg) mobData.module = m.module;
        }
      } else {
        category = "others";
        mobData.typepath = m.type;
      }
    }
    if (!escaped) {
      if (stationEvacuated() && (onCentCom(m) || onSyndieBase(m))) {
        escaped = "escapees";
        escapees++;
        const T = m.getTurf();
        if (T && shuttleAreas.has(T.area)) shuttleEscapees++;
      } else {
        escaped = "abandoned";
      }
    }
    if (escaped === "ghosts") {
      fileData.ghosts.push(mobData);
    } else if (!m.mind) {
      // A mindless mob is counted by its kind
      const npcs = fileData[escaped].npcs;
      const name = String(resolvedVars(m.type).name ?? m.name);
      npcs[name] = (npcs[name] ?? 0) + 1;
    } else {
      if (!category) {
        category = "others";
        Object.assign(mobData, { name: m.name, typepath: m.type });
      }
      fileData[escaped][category].push(mobData);
    }
  }
  const integrity = stationIntegrity();
  fileData["additional data"]["station integrity"] = integrity;
  writeLogJson("round_end_data.json", fileData);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "round_end_stats", survivors, ["survivors", "total"]);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "round_end_stats", escapees, ["escapees", "total"]);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "round_end_stats", SSticker.joinedPlayers.size, ["players", "total"]);
  SSblackbox.recordFeedback(FeedbackType.NestedTally, "round_end_stats", SSticker.joinedPlayers.size - survivors, ["players", "dead"]);
  return { survivors, escapees, shuttleEscapees, stationIntegrity: integrity };
}

/** gather_antag_data(): every antagonist, their team and how their objectives went */
function gatherAntagData(): void {
  let teamGid = 1;
  const teamIds = new Map<unknown, number>();
  for (const A of allAntags) {
    if (!A.owner) continue;
    const team = A.getTeam();
    let teamInfo: Record<string, unknown> = {};
    if (team) {
      if (!teamIds.has(team)) teamIds.set(team, teamGid++);
      teamInfo = { type: team.type, name: team.name, id: teamIds.get(team) };
    }
    SSblackbox.recordFeedback(FeedbackType.Associative, "antagonists", 1, {
      key: A.owner.userkey,
      name: A.owner.name,
      antagonist_type: A.type,
      antagonist_name: A.name,
      objectives: A.objectives.map((O) => ({ objective_type: O.constructor.name, text: O.explanationText, result: O.checkCompletion() ? "SUCCESS" : "FAIL" })),
      team: teamInfo,
    });
  }
}

/** record_nuke_disk_location(): where the nuclear disk ended up, and who had it */
function recordNukeDiskLocation(): void {
  const N = [...world.atoms.values()].find((A) => A.isType("/obj/item/disk/nuclear") && !A.destroyed);
  if (!N) return;
  const data: Record<string, unknown> = {};
  const T = N.getTurf();
  if (T) Object.assign(data, { x: T.x, y: T.y, z: T.z });
  // get_atom_on_turf(N, /mob/living): the outermost holder, stopping at a living mob
  let outer = N;
  while (outer.loc && !outer.loc.isType("/turf") && !(outer instanceof Living)) outer = outer.loc;
  if (outer !== N) data.holder = outer instanceof Living ? outer.realName : outer.name;
  SSblackbox.recordFeedback(FeedbackType.Associative, "roundend_nukedisk", 1, data);
}

/** gather_newscaster(): the round's news channels, stories, comments and the wanted notice */
function gatherNewscaster(): void {
  const fileData: Record<string, unknown> = {};
  newsNetwork.channels.forEach((channel, i) => {
    fileData[String(i + 1)] = {
      "channel name": channel.channelName,
      author: channel.author,
      censored: channel.censored ? 1 : 0,
      "author censored": channel.authorCensor ? 1 : 0,
      messages: channel.messages.map((message) => ({
        author: message.author,
        "time stamp": message.timeStamp,
        censored: message.bodyCensor ? 1 : 0,
        "author censored": message.authorCensor ? 1 : 0,
        "photo file": message.photoFile,
        "photo caption": message.caption,
        body: message.body,
        comments: message.comments.map((comment) => ({ author: comment.author, "time stamp": comment.timeStamp, body: comment.body })),
      })),
    };
  });
  const wanted = newsNetwork.wantedIssue;
  if (wanted.active) fileData.wanted = { author: wanted.scannedUser ?? "", criminal: wanted.criminal ?? "", description: wanted.body ?? "", "photo file": wanted.photoFile };
  writeLogJson("newscaster.json", fileData);
}

/** law_report(): every AI's laws and minions, then the cyborgs without an AI */
function lawReport(): string {
  const parts: string[] = [];
  let borgSpacer = false;
  for (const aiPlayer of world.instancesOf(AI)) {
    if (aiPlayer.mind) {
      parts.push(`<b>${e(aiPlayer.name)}</b> (Played by: <b>${e(aiPlayer.mind.userkey ?? "")}</b>)'s laws ${aiPlayer.stat !== Stat.Dead ? "at the end of the round" : "when it was <span class='redtext'>deactivated</span>"} were:`);
      parts.push(...aiPlayer.laws.getLawList(true));
    }
    parts.push(`<b>Total law changes: ${aiPlayer.lawChangeCounter}</b>`);
    const robots = aiPlayer.connectedRobots;
    if (robots.length) {
      let borgNum = robots.length;
      parts.push(`<br><b>${e(aiPlayer.realName)}</b>'s minions were:`);
      for (const robo of robots) {
        borgNum--;
        if (robo.mind) parts.push(`<b>${e(robo.name)}</b> (Played by: <b>${e(robo.mind.userkey ?? "")}</b>)${robo.stat === Stat.Dead ? " <span class='redtext'>(Deactivated)</span>" : ""}${borgNum ? ", " : ""}`);
      }
    }
    borgSpacer = true;
  }
  for (const robo of world.instancesOf(Cyborg)) {
    if (robo.connectedAi || !robo.mind) continue;
    parts.push(
      `${borgSpacer ? "<br>" : ""}<b>${e(robo.name)}</b> (Played by: <b>${e(robo.mind.userkey ?? "")}</b>) ${robo.stat !== Stat.Dead ? "<span class='greentext'>survived</span> as an AI-less borg!" : "was <span class='redtext'>unable to survive</span> the rigors of being a cyborg without an AI."} Its laws were:`,
    );
    parts.push(...robo.laws.getLawList(true));
    borgSpacer = true;
  }
  return parts.length ? `<div class='panel stationborder'>${parts.join("<br>")}</div>` : "";
}

/** goal_report() */
function goalReport(): string {
  if (!stationGoals.length) return "";
  return `<div class='panel stationborder'><ul>${stationGoals.map((G) => G.getResult()).join("")}</ul></div>`;
}

/** medal_report() */
function medalReport(): string {
  if (!commendations.length) return "";
  return `<div class='panel stationborder'>${["<span class='header'>Medal Commendations:</span>", ...commendations].join("<br>")}</div>`;
}

/**
 * build_roundend_report(): the part everyone sees. The mode's special report, the AI laws, the antagonists (with the
 * reports of groups that have no team datum here, like the monkeys and fugitives, after the teams), medals and goals
 */
function buildRoundendReport(): string {
  const extra: string[] = [];
  world.events.emit("roundEndReport", extra);
  return [SSticker.mode?.specialReport() ?? "", lawReport(), antagReport(), ...extra, medalReport(), goalReport()].join("");
}

/** survivor_report(): the round's statistics */
function survivorReport(popcount: Popcount): string {
  const parts: string[] = [];
  if (SSticker.roundId) parts.push(`${FOURSPACES}Round ID: <b>${SSticker.roundId}</b>`);
  parts.push(`${FOURSPACES}Shift Duration: <B>${displayTimeText((world.time - SSticker.roundStartTime))}</B>`);
  parts.push(`${FOURSPACES}Station Integrity: <B>${SSticker.mode?.stationWasNuked ? "<span class='redtext'>Destroyed</span>" : `${popcount.stationIntegrity}%`}</B>`);
  const totalPlayers = SSticker.joinedPlayers.size;
  if (totalPlayers) {
    const percent = (n: number) => Math.round((n / totalPlayers) * 100 * 10) / 10;
    parts.push(`${FOURSPACES}Total Population: <B>${totalPlayers}</B>`);
    if (stationEvacuated()) {
      parts.push(`<BR>${FOURSPACES}Evacuation Rate: <B>${popcount.escapees} (${percent(popcount.escapees)}%)</B>`);
      parts.push(`${FOURSPACES}(on emergency shuttle): <B>${popcount.shuttleEscapees} (${percent(popcount.shuttleEscapees)}%)</B>`);
    }
    parts.push(`${FOURSPACES}Survival Rate: <B>${popcount.survivors} (${percent(popcount.survivors)}%)</B>`);
    if (SSblackbox.firstDeath) {
      const ded = SSblackbox.firstDeath;
      parts.push(`${FOURSPACES}First Death: <b>${e(ded.name)}, ${e(ded.role ?? "")}, at ${e(ded.area)}. Damage taken: ${ded.damage}.${ded.lastWords ? ` Their last words were: "${e(ded.lastWords)}"` : ""}</b>`);
    } else {
      parts.push(`${FOURSPACES}<i>Nobody died this shift!</i>`);
    }
  }
  return parts.join("<br>");
}

/** personal_report(): how this client's character fared, then the survivor statistics */
function personalReport(p: Player): string {
  const parts: string[] = [];
  const M = p.mob;
  const station = e(stationName());
  if (M?.mind) {
    if (M.stat !== Stat.Dead && !M.isType("/mob/living/brain")) {
      if (stationEvacuated() && !onCentCom(M) && !onSyndieBase(M)) {
        parts.push("<div class='panel stationborder'>", `<span class='marooned'>You managed to survive, but were marooned on ${station}...</span>`);
      } else {
        parts.push("<div class='panel greenborder'>", `<span class='greentext'>You managed to survive the events on ${station} as ${e(M.realName)}.</span>`);
      }
    } else {
      parts.push("<div class='panel redborder'>", `<span class='redtext'>You did not survive the events on ${station}...</span>`);
    }
  } else {
    parts.push("<div class='panel stationborder'>");
  }
  parts.push("<br>", survivorReportText, "</div>");
  return parts.join("");
}

function reportFile(p: Player): string {
  return path.join(REPORT_DIR, `${p.userkey}.html`);
}

/** show_roundend_report(): this round's report, saved for the client, or the one they saw last */
function showRoundendReport(p: Player, previous: boolean): void {
  let content: string;
  if (!previous) {
    content = personalReport(p) + commonReport;
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(reportFile(p), content);
  } else {
    const file = reportFile(p);
    if (!fs.existsSync(file)) return;
    content = fs.readFileSync(file, "utf8");
  }
  p.openWindow({ id: "roundend", kind: "html", title: "Round End Report", width: 800, height: 600, data: { html: `<style>${ROUNDEND_CSS}</style><div class='roundend-report'>${content}</div>` } });
}

/**
 * html/browser/roundend.css, which the original's report window loads (roundend_report.add_stylesheet()): what
 * survived or succeeded in green, what didn't in red, each section in a panel underlined in its colour. Kept to the
 * report, as the page has the rest of the game's styles in it
 */
const ROUNDEND_CSS = `
.roundend-report { background-color: #272727; color: #efefef; padding: 6px; }
.roundend-report .greentext { color: #90ee90; font-weight: bold; }
.roundend-report .greentext_alt { color: green; }
.roundend-report .redtext { color: #ef2f3c; font-weight: bold; }
.roundend-report .bluetext { color: #517fff; font-weight: bold; }
.roundend-report .neutraltext { font-weight: bold; }
.roundend-report .marooned { color: rgb(109, 109, 255); font-weight: bold; }
.roundend-report .header { font-size: 24px; font-weight: bold; }
.roundend-report .big { font-size: 24px; }
.roundend-report .medaltext { color: #add8e6; }
.roundend-report .codephrase { color: #ef2f3c; }
.roundend-report .redborder { border-bottom: 2px solid #ef2f3c; }
.roundend-report .greenborder { border-bottom: 2px solid #90ee90; }
.roundend-report .clockborder { border-bottom: 2px solid #B18B25; }
.roundend-report .stationborder { border-bottom: 2px solid #add8e6; }
.roundend-report li { margin-bottom: 0.2rem; }
.roundend-report .panel { background-color: #313131; padding: 10px; border-radius: 10px; margin-bottom: 5px; }
.roundend-report .tooltip_container { position: relative; font-size: 24px; }
.roundend-report .tooltip_hover { visibility: hidden; position: absolute; z-index: 1; width: 220px; font-size: 14px; border: 4px solid #272727; background: #363636; color: white; top: 100%; left: 30px; }
.roundend-report .tooltip_container:hover .tooltip_hover { visibility: visible; }
`;

/** give_show_report_button(): an action button and a chat link to see the report again */
function giveShowReportButton(p: Player): void {
  p.mob?.addAction({
    id: "roundend_report",
    name: "Show roundend report",
    icon: "icons/mob/actions",
    state: "round_end",
    use: () => showReportAgain(p),
  });
  p.toChat("<a href='#' data-action='ui' data-ui='roundend' data-act='show'>Show roundend report again</a>");
}

function showReportAgain(p: Player): void {
  if (commonReport && SSticker.phase === "ending") showRoundendReport(p, false);
}

/** display_report(): build the shared parts once, then show every client their own report */
function displayReport(popcount: Popcount): void {
  commonReport = buildRoundendReport();
  survivorReportText = survivorReport(popcount);
  for (const p of world.players) {
    showRoundendReport(p, false);
    giveShowReportButton(p);
  }
}

/** declare_completion(): everything the round does as it ends, after the round end events have run */
function declareCompletion(): void {
  world.broadcast("<BR><BR><BR><span class='big bold'>The round has ended.</span>", ChatType.RoundEnd);
  log(LogCategory.Game, "The round has ended.");
  for (const p of world.players) playTitleMusic(p, 40);
  const popcount = gatherRoundendFeedback();
  displayReport(popcount);
  // Every antag HUD for everyone: see who was really evil the whole time
  for (const H of allAntagHuds) for (const p of world.players) if (p.mob) H.addHudTo(p.mob);
  // Set the news report and the mode result
  SSticker.recordRoundResult();
  sendNewsReport(SSticker.newsReport);
  // The antagonists, for the log
  const totalAntagonists = new Map<string, string[]>();
  for (const A of allAntags) {
    if (!A.owner) continue;
    totalAntagonists.set(A.name, [...(totalAntagonists.get(A.name) ?? []), `${A.owner.userkey ?? "*no key*"}/(${A.owner.name ?? ""})`]);
  }
  log(LogCategory.Game, "Antagonists at round end were...");
  for (const [antagName, L] of totalAntagonists) log(LogCategory.Game, `${antagName}s :${L.join(", ")}.`);
  gatherNewscaster();
  // Stop collecting feedback during grifftime
  SSblackbox.seal();
}

world.events.on("declareCompletion", declareCompletion);

registerUI("roundend", (p, action) => {
  if (action === "show") showReportAgain(p);
});

addVerb({ name: "show_previous_roundend_report", label: "Your Last Round", category: "OOC", run: (p) => showRoundendReport(p, true) });
