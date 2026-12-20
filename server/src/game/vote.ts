// controllers/subsystem/vote.dm: restart, game mode, map and custom votes, the voting panel, and the Vote! button
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import { Stat } from "../engine/mob";
import type { Player } from "../net/player";
import { settings } from "../config";
import { log, LogCategory } from "../log";
import { Subsystem, Master } from "../controllers/master";
import { registerUI } from "./ui";
import { addVerb } from "./verbs";
import { prompts } from "./input";
import { messageAdmins } from "./announce";
import { pick, displayTimeText } from "./util";
import { votableModes } from "./gamemodes/game_mode";
import { SSticker, saveMode } from "./ticker";
import { maplist, defaultMap, changemap, SSmapping } from "./map_config";
import { R_ADMIN, R_SERVER } from "../admin/rights";

/** The kinds of vote */
export enum VoteMode {
  Restart = "restart",
  Gamemode = "gamemode",
  Map = "map",
  Custom = "custom",
}

const RESTART_ROUND = "Restart Round";
const CONTINUE_PLAYING = "Continue Playing";
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

class VoteSubsystem extends Subsystem {
  override name = "vote";
  override wait = 1000;
  initiator: string | null = null;
  startedTime: number | null = null;
  timeRemaining = 0;
  mode: VoteMode | null = null;
  question: string | null = null;
  /** Each option and its votes, in the order offered */
  choices = new Map<string, number>();
  /** The userkeys that have voted */
  voted = new Set<string>();
  /** Who has the voting panel open */
  voting = new Set<Player>();
  /** The players given a Vote! button */
  generatedActions = new Set<Player>();

  override fire() {
    if (!this.mode) return;
    this.timeRemaining = Math.floor(((this.startedTime ?? 0) + settings.game.votePeriod - world.time) / 1000);
    if (this.timeRemaining < 0) {
      this.result();
      for (const C of this.voting) C.closeWindow("vote");
      this.reset();
    } else for (const C of this.voting) C.updateWindow("vote", { html: this.interface(C) });
  }

  reset() {
    this.initiator = null;
    this.timeRemaining = 0;
    this.mode = null;
    this.question = null;
    this.choices.clear();
    this.voted.clear();
    this.voting.clear();
    this.removeActionButtons();
  }

  private add(option: string, votes: number) {
    this.choices.set(option, (this.choices.get(option) ?? 0) + votes);
  }

  /** get_result(): every option with the most votes, counting non-voters towards the default where configured */
  getResult(): string[] {
    let greatestVotes = 0;
    for (const votes of this.choices.values()) if (votes > greatestVotes) greatestVotes = votes;
    if (!settings.game.defaultNoVote && this.choices.size) {
      const nonVoters = [...world.players].filter((C) => C.connected && !this.voted.has(C.userkey) && !C.isAfk());
      if (nonVoters.length > 0) {
        if (this.mode === VoteMode.Restart) {
          this.add(CONTINUE_PLAYING, nonVoters.length);
          if (this.choices.get(CONTINUE_PLAYING)! >= greatestVotes) greatestVotes = this.choices.get(CONTINUE_PLAYING)!;
        } else if (this.mode === VoteMode.Gamemode) {
          const master = SSticker.modeChoice;
          if (this.choices.has(master)) {
            this.add(master, nonVoters.length);
            if (this.choices.get(master)! >= greatestVotes) greatestVotes = this.choices.get(master)!;
          }
        } else if (this.mode === VoteMode.Map) {
          for (const C of nonVoters) {
            const preferred = C.prefs.preferredMap || defaultMap()?.mapName;
            if (!preferred) continue;
            this.add(preferred, 1);
            greatestVotes = Math.max(greatestVotes, this.choices.get(preferred)!);
          }
        }
      }
    }
    if (!greatestVotes) return [];
    return [...this.choices].filter(([, votes]) => votes === greatestVotes).map(([option]) => option);
  }

  /** announce_result(): the tally to everyone, and the winner (a tie is settled at random) */
  announceResult(): string | null {
    const winners = this.getResult();
    let text = "";
    let winner: string | null = null;
    if (winners.length > 0) {
      text += this.question ? `<b>${escapeHtml(this.question)}</b>` : `<b>${capitalize(this.mode ?? "")} Vote</b>`;
      for (const [option, votes] of this.choices) text += `\n<b>${escapeHtml(option)}:</b> ${votes || 0}`;
      if (this.mode !== VoteMode.Custom) {
        // The original starts the text over on a tie, dropping the tally
        if (winners.length > 1) {
          text = "\n<b>Vote Tied Between:</b>";
          for (const option of winners) text += `\n\t${escapeHtml(option)}`;
        }
        winner = pick(winners);
        text += `\n<b>Vote Result: ${escapeHtml(winner)}</b>`;
      } else text += `\n<b>Did not vote:</b> ${[...world.players].filter((C) => C.connected).length - this.voted.size}`;
    } else text += "<b>Vote Result: Inconclusive - No Votes!</b>";
    log(LogCategory.Vote, text);
    this.removeActionButtons();
    world.broadcast(`\n<font color='purple'>${text}</font>`);
    return winner;
  }

  /** result(): act on the winner: restart the round, save the mode, or set the next map */
  result(): string | null {
    const winner = this.announceResult();
    let restart = false;
    if (winner) {
      switch (this.mode) {
        case VoteMode.Restart:
          if (winner === RESTART_ROUND) restart = true;
          break;
        case VoteMode.Gamemode:
          if (SSticker.modeChoice !== winner) {
            saveMode(winner);
            if (!SSticker.hasRoundStarted()) SSticker.modeChoice = winner;
          }
          break;
        case VoteMode.Map: {
          const VM = maplist.get(winner);
          if (VM) changemap(VM);
          SSmapping.mapVoted = true;
          break;
        }
      }
    }
    if (restart) {
      const activeAdmins = [...world.players].some((C) => C.connected && !C.isAfk() && C.checkRights(R_SERVER));
      if (!activeAdmins) void SSticker.reboot("Restart vote successful.", "restart vote");
      else {
        world.broadcast("<span style='boldannounce'>Notice:Restart vote will not restart the server automatically because there are active admins on.</span>");
        messageAdmins("A restart vote has passed, but there are active admins on with +server, so it has been canceled. If you wish, you may restart the server.");
      }
    }
    return winner;
  }

  /** submit_vote(): one vote per userkey, by the option's number */
  submitVote(p: Player, vote: number): number {
    if (!this.mode) return 0;
    if (settings.game.noDeadVote && p.mob?.stat === Stat.Dead && !p.isAdmin()) return 0;
    if (this.voted.has(p.userkey)) return 0;
    const option = [...this.choices.keys()][vote - 1];
    if (!Number.isInteger(vote) || option === undefined) return 0;
    this.voted.add(p.userkey);
    this.add(option, 1);
    return vote;
  }

  /** initiate_vote(): start a vote unless one ran too recently (admins aside) */
  async initiateVote(p: Player, voteType: VoteMode, initiatorKey: string): Promise<boolean> {
    if (this.mode) return false;
    if (this.startedTime !== null) {
      const nextAllowedTime = this.startedTime + settings.game.voteDelay;
      if (nextAllowedTime > world.time && !p.isAdmin()) {
        p.toChat(`<span class='warning'>A vote was initiated recently, you must wait ${displayTimeText(nextAllowedTime - world.time)} before a new vote can be started!</span>`);
        return false;
      }
    }
    this.reset();
    switch (voteType) {
      case VoteMode.Restart:
        this.choices.set(RESTART_ROUND, 0).set(CONTINUE_PLAYING, 0);
        break;
      case VoteMode.Gamemode:
        for (const m of votableModes()) this.choices.set(m, 0);
        break;
      case VoteMode.Map:
        for (const VM of maplist.values()) if (VM.votable) this.choices.set(VM.mapName, 0);
        break;
      case VoteMode.Custom: {
        // Prompts go to a mob, so a custom vote needs one
        if (!p.mob) return false;
        this.question = (await prompts.text(p.mob, "Vote", "What is the vote for?", 1024))?.trim() || null;
        if (!this.question) return false;
        for (let i = 1; i <= 10; i++) {
          const option = capitalize((await prompts.text(p.mob, "Vote", "Please enter an option or hit cancel to finish", 1024))?.trim() ?? "");
          if (!option || this.mode || !p.connected) break;
          this.choices.set(option, 0);
        }
        break;
      }
      default:
        return false;
    }
    this.mode = voteType;
    this.initiator = initiatorKey;
    this.startedTime = world.time;
    let text = `${capitalize(this.mode)} vote started by ${escapeHtml(this.initiator)}.`;
    if (this.mode === VoteMode.Custom) text += `\n${escapeHtml(this.question ?? "")}`;
    log(LogCategory.Vote, text);
    const vp = settings.game.votePeriod;
    world.broadcast(`\n<font color='purple'><b>${text}</b>\nType <b>vote</b> or click <a href='#' data-action='ui' data-ui='vote' data-act='open'>here</a> to place your votes.\nYou have ${displayTimeText(vp)} to vote.</font>`);
    this.timeRemaining = Math.floor(vp / 1000);
    for (const C of world.players) {
      if (!C.connected || !C.mob) continue;
      C.mob.addAction({ id: "vote", name: this.question ? `Vote: ${this.question}` : "Vote!", icon: "icons/mob/actions", state: "vote", use: () => this.triggerAction(C) });
      this.generatedActions.add(C);
    }
    return true;
  }

  /** /datum/action/vote/Trigger(): open the panel, and the button goes */
  private triggerAction(C: Player) {
    openVote(C);
    C.mob?.removeAction("vote");
    this.generatedActions.delete(C);
  }

  /** remove_action_buttons() */
  removeActionButtons() {
    for (const C of this.generatedActions) C.mob?.removeAction("vote");
    this.generatedActions.clear();
  }

  /** interface(): the options and their votes, or the votes that can be started */
  interface(C: Player): string {
    const admin = C.isAdmin();
    const trialmin = C.checkRights(R_ADMIN);
    this.voting.add(C);
    const link = (vote: string, label: string) => `<a href='#' data-act='vote' data-p='{"vote":"${vote}"}'>${label}</a>`;
    let out = "";
    if (this.mode) {
      out += this.question ? `<h2>Vote: '${escapeHtml(this.question)}'</h2>` : `<h2>Vote: ${capitalize(this.mode)}</h2>`;
      out += `Time Left: ${this.timeRemaining} s<hr><ul>`;
      let i = 1;
      for (const [option, votes] of this.choices) out += `<li>${link(String(i++), escapeHtml(option))} (${votes || 0} votes)</li>`;
      out += "</ul><hr>";
      if (admin) out += `(${link("cancel", "Cancel Vote")}) `;
    } else {
      out += "<h2>Start a vote:</h2><hr><ul><li>";
      const avr = settings.game.allowVoteRestart;
      out += trialmin || avr ? link("restart", "Restart") : "<font color='grey'>Restart (Disallowed)</font>";
      if (trialmin) out += `\t(${link("toggle_restart", avr ? "Allowed" : "Disallowed")})`;
      out += "</li><li>";
      const avm = settings.game.allowVoteMode;
      out += trialmin || avm ? link("gamemode", "GameMode") : "<font color='grey'>GameMode (Disallowed)</font>";
      if (trialmin) out += `\t(${link("toggle_gamemode", avm ? "Allowed" : "Disallowed")})`;
      out += "</li>";
      const avmap = settings.game.allowVoteMap;
      out += trialmin || avmap ? link("map", "Map") : "<font color='grey'>Map (Disallowed)</font>";
      if (trialmin) out += `\t(${link("toggle_map", avmap ? "Allowed" : "Disallowed")})`;
      out += "</li>";
      if (trialmin) out += `<li>${link("custom", "Custom")}</li>`;
      out += "</ul><hr>";
    }
    out += `<a href='#' data-act='vote' data-p='{"vote":"close"}' style='position:absolute;right:50px'>Close</a>`;
    return out;
  }

  /** Topic(): a click on the voting panel */
  async topic(p: Player, vote: string): Promise<void> {
    const trialmin = p.checkRights(R_ADMIN);
    switch (vote) {
      case "close":
        this.voting.delete(p);
        p.closeWindow("vote");
        return;
      case "cancel":
        if (p.isAdmin()) this.reset();
        break;
      case "toggle_restart":
        if (trialmin) settings.game.allowVoteRestart = !settings.game.allowVoteRestart;
        break;
      case "toggle_gamemode":
        if (trialmin) settings.game.allowVoteMode = !settings.game.allowVoteMode;
        break;
      case "toggle_map":
        if (trialmin) settings.game.allowVoteMap = !settings.game.allowVoteMap;
        break;
      case VoteMode.Restart:
        if (settings.game.allowVoteRestart || p.isAdmin()) await this.initiateVote(p, VoteMode.Restart, p.key);
        break;
      case VoteMode.Gamemode:
        if (settings.game.allowVoteMode || p.isAdmin()) await this.initiateVote(p, VoteMode.Gamemode, p.key);
        break;
      case VoteMode.Map:
        if (settings.game.allowVoteMap || p.isAdmin()) await this.initiateVote(p, VoteMode.Map, p.key);
        break;
      case VoteMode.Custom:
        if (p.isAdmin()) await this.initiateVote(p, VoteMode.Custom, p.key);
        break;
      default:
        this.submitVote(p, Math.round(Number(vote)));
    }
    openVote(p);
  }
}

export const SSvote = new VoteSubsystem();
Master.add(SSvote);

/** mob/verb/vote(): the voting panel */
export function openVote(p: Player): void {
  p.openWindow({ id: "vote", kind: "browse", title: "Voting Panel", width: 400, height: 400, data: { html: SSvote.interface(p) } });
}

registerUI("vote", (p, action, params) => {
  if (action === "open") openVote(p);
  else if (action === "vote") void SSvote.topic(p, String(params.vote ?? ""));
});
// The panel's own close button is the Close link
world.events.on("uiClosed", (p: Player, id: string) => {
  if (id === "vote") SSvote.voting.delete(p);
});

addVerb({ name: "vote", label: "Vote", category: "OOC", run: (p) => openVote(p) });
