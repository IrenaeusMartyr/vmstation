// A round of the frontier (a departure, docs/2026-12-21-frontier.md): it starts with four crews arriving, ends when a
// faction has the influence to call the Reach its own or when time runs out, and is told back at the end. There is no
// evacuation shuttle, no intercept report and no station goal.
import { displayTimeText } from "../util";
import { escapeHtml as e } from "../../engine/atom";
import { settings } from "../../config";
import { world } from "../../engine/world";
import type { Player } from "../../net/player";
import { GameMode, registerGameMode, type RoundResult } from "../gamemodes/game_mode";
import { FACTIONS, factionOfMind, resetStandings, standings, SHIP_SPECS, type FactionId } from "./factions";
import { ranking, tally, tellReach } from "./influence";
import { SSshuttle } from "../shuttle/emergency";
import { isFrontier } from "./mode";

/** What the consoles, the lobby and the status tab need to know of the round */
const round = { startedAt: -1, winner: null as FactionId | null, warned: 0, told: 0 };
export const frontierHooks = {
  /** Once every two seconds of the round: markers pay, and the rest of what keeps time (reach.ts) */
  tick: () => {},
  /** The round begins: the ships are there and the crews aboard */
  start: () => {},
  /** What a faction has been told to do and hasn't yet (orders.ts) */
  orders: (_f: FactionId): string[] => [],
  /** What a faction has built to live in, and what it wants (towns.ts) */
  towns: (_f: FactionId): string[] => [],
  /** What is going on in the Reach, in a line, or nothing (events.ts) */
  news: (): string | null => null,
  /** Lines the other systems add to a faction's part of the report */
  report: [] as ((faction: FactionId) => string[])[],
};

export function secondsLeft(): number | null {
  if (round.startedAt < 0) return null;
  return Math.max(0, Math.round((round.startedAt + settings.game.frontierMinutes * 600 - world.time) / 10));
}
export const roundInfo = () => ({ target: settings.game.frontierInfluence, secondsLeft: secondsLeft() });

export class FrontierMode extends GameMode {
  readonly name = "the Lantern Reach";
  override type = "/datum/game_mode/frontier";
  readonly configTag = "frontier";
  override votable = false;
  override announceSpan = "notice";
  override announceText = "Four crews, nine worlds, one wreck and one lantern. Fly out, plant your flags, and hold them.";

  override canStart(): boolean {
    return true;
  }

  override postSetup(): boolean {
    round.startedAt = world.time;
    round.winner = null;
    round.warned = round.told = 0;
    tally.open = true;
    frontierHooks.start();
    this.gamemodeReady = true;
    return true;
  }

  override process(): void {
    if (!tally.open) return;
    frontierHooks.tick();
    const target = settings.game.frontierInfluence;
    const [first] = ranking();
    const best = standings[first].influence;
    // The Reach hears when somebody is a quarter, a half and most of the way there
    const part = [0.25, 0.5, 0.75, 0.9].filter((n) => best >= target * n).length;
    if (part > round.told) {
      round.told = part;
      const share = ["a quarter", "half", "three quarters", "nine tenths"][part - 1];
      tellReach("Candlewick Harbour", `<b style='color:${FACTIONS[first].color}'>${e(FACTIONS[first].name)}</b> ${FACTIONS[first].name.endsWith("Colonies") ? "have" : "has"} ${share} of the influence it takes to call the Reach their own.`);
    }
    const left = secondsLeft() ?? Infinity;
    const warnings = [1800, 600, 120].filter((s) => left <= s).length;
    if (warnings > round.warned) {
      round.warned = warnings;
      tellReach("Candlewick Harbour", `The survey closes in about <b>${displayTimeText(left * 10)}</b>. Whoever has the most influence then takes the Reach. ${e(FACTIONS[first].name)} lead${FACTIONS[first].name.endsWith("Colonies") ? "" : "s"} with ${Math.floor(best)}.`);
    }
  }

  override checkFinished(forceEnding = false): boolean {
    if (!this.gamemodeReady || !tally.open) return false;
    const [first, second] = ranking();
    const reached = standings[first].influence >= settings.game.frontierInfluence;
    const outOfTime = secondsLeft() === 0;
    if (!reached && !outOfTime && !forceEnding) return false;
    tally.open = false;
    round.winner = standings[first].influence > standings[second].influence ? first : null;
    const F = round.winner ? FACTIONS[round.winner] : null;
    for (const p of world.players) {
      if (p.inLobby || !p.connected) continue;
      const won = !!round.winner && factionOfMind(p.mind ?? p.mob?.mind) === round.winner;
      p.sendSound({ file: `sound/vm/space/${won ? "victory" : "defeat"}`, volume: 70 });
    }
    tellReach(
      F ? `The Reach goes to ${F.theName}` : "Nobody takes the Reach",
      F ? `${reached ? "The other flags come down one by one, or ought to." : "Time is up, and the register is closed."} <i>${e(F.motto)}</i>` : "Time is up with the count level. The register is closed with the line left blank.",
      null,
    );
    return true;
  }

  override makeAntagChance(): void {}
  override generateStationGoals(): void {}

  override specialReport(): string {
    const parts: string[] = [];
    const W = round.winner ? FACTIONS[round.winner] : null;
    parts.push(`<div class='panel stationborder'><span class='header'>The Lantern Reach</span><br>${W ? `<b style='color:${W.color}'>${e(W.name)}</b> took it.` : "Nobody took it."} It was fought over for ${displayTimeText(Math.max(0, world.time - round.startedAt))}.</div>`);
    for (const id of ranking()) {
      const F = FACTIONS[id];
      const S = standings[id];
      const crew = [...world.players].filter((p) => factionOfMind(p.mind ?? p.mob?.mind) === id);
      const best = [...S.deeds].filter((d) => d.influence > 0).sort((a, b) => b.influence - a.influence).slice(0, 5).sort((a, b) => a.at - b.at);
      const ships = SHIP_SPECS.filter((X) => X.faction === id).map((X) => `${e(X.name)}: ${SSshuttle.getShuttle(X.id)?.tiles.length ? "<span class='greentext'>flying</span>" : "<span class='redtext'>lost</span>"}`);
      parts.push(
        `<div class='panel' style='border-bottom:2px solid ${F.color}'><span class='header' style='color:${F.color}'>${e(F.name)}: ${Math.floor(S.influence)}</span><br>` +
          `Markers ${Math.floor(S.earned.markers)}, surveys ${Math.floor(S.earned.surveys)}, contracts ${Math.floor(S.earned.contracts)}, battles ${Math.floor(S.earned.battles)}${S.earned.towns ? `, towns ${Math.floor(S.earned.towns)}` : ""}. ${S.credits} credits in the purse.<br>` +
          `${ships.join("; ")}.<br>` +
          frontierHooks.report.flatMap((f) => f(id)).map((l) => `${l}<br>`).join("") +
          (crew.length ? `Crew: ${crew.map((p) => `<b>${e(p.mob?.mind?.name ?? p.mind?.name ?? p.key)}</b> (${e((p.mind ?? p.mob?.mind)?.assignedRole ?? "crew")})`).join(", ")}<br>` : (settings.game.frontierRivals ? "<i>Her own company flew her.</i><br>" : "<i>Nobody signed on.</i><br>")) +
          (best.length ? `<ul>${best.map((d) => `<li>${displayTimeText(d.at - round.startedAt)}: ${e(d.text)} (+${Math.round(d.influence)})</li>`).join("")}</ul>` : "") +
          "</div>",
      );
    }
    return parts.join("");
  }

  override setRoundResult(): RoundResult {
    return { modeResult: round.winner ? `win - ${round.winner}` : "draw", newsReport: null };
  }
}
registerGameMode(FrontierMode);

/** The status tab: how each faction stands, and how long is left */
export function frontierStatLines(p: Player | null): [string, string][] {
  if (!isFrontier() || round.startedAt < 0) return [];
  const mine = factionOfMind(p?.mind ?? p?.mob?.mind);
  const out: [string, string][] = [["Influence to win", String(settings.game.frontierInfluence)]];
  for (const id of ranking()) out.push([`${id === mine ? "> " : ""}${FACTIONS[id].name}`, String(Math.floor(standings[id].influence))]);
  if (mine) {
    out.push(["Credits", String(standings[mine].credits)]);
    frontierHooks.orders(mine).forEach((l, i) => out.push([i ? "" : "Orders", l]));
    frontierHooks.towns(mine).forEach((l, i) => out.push([i ? "" : "Towns", l]));
  }
  const left = secondsLeft();
  if (left !== null) out.push(["Survey closes in", `${Math.floor(left / 3600)}:${String(Math.floor((left % 3600) / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`]);
  const news = frontierHooks.news();
  if (news) out.push(["Harbour news", news]);
  return out;
}

if (isFrontier()) resetStandings();
