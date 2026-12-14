// Player polls: poll_management.dm's poll datums and load_poll_data(), and new_player/poll.dm's voting windows.
// vm/station change: you need 5 hours played (configurable, the poll's minimum_playtime) to vote, and you can
// open the polls from anywhere (the OOC tab's Show Polls), not just the lobby
import type { Player } from "../net/player";
import { S2C } from "@vmstation/shared";
import { db, PollType, type PollOptionRow, type PollQuestionRow, type PollVoteSave } from "../database/db";
import { escapeHtml } from "../engine/atom";
import { registerUI } from "./ui";
import { settings } from "../config";
import { SSticker } from "./ticker";

let refCounter = 0;
/** REF(): what the windows' links and form fields name a poll or an option by */
const newRef = () => `[0x${(0x21000000 + ++refCounter).toString(16)}]`;

/** GLOB.polls */
export const polls: PollQuestion[] = [];
/** GLOB.poll_options */
export const pollOptions: PollOption[] = [];

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** /datum/poll_question: a running poll loaded from the database, or one an admin is creating */
export class PollQuestion {
  readonly ref = newRef();
  /** Reference list of the options for this poll, not used by text response polls */
  options: PollOption[] = [];
  /** Table id of this poll, null until it has been created */
  pollId: number | null = null;
  pollType: PollType | null = null;
  /** How many players have voted or responded */
  pollVotes = 0;
  /** Userkey of the poll's original author */
  createdBy: string;
  /** YYYY-MM-DD HH:MM:SS */
  startDatetime: string | null = null;
  endDatetime: string | null = null;
  question: string | null = null;
  /** Shown only when responding to a poll */
  subtitle: string | null = null;
  adminOnly = false;
  /** The number of responses recorded in a multiple-choice poll */
  optionsAllowed: number | null = null;
  /** Hint for statbus, not used by the game */
  dontShow = false;
  allowRevoting = false;
  /** Submitted or loaded from the db, so the management panel opens with the edit functions */
  editReady = false;
  /** Duration data while creating or editing: a number with an interval, or an end datetime */
  duration: number | string | null = null;
  interval: string | null = null;
  /** Doesn't start until later: still listed for editing but not for voting */
  futurePoll = false;
  /** vm/station: the minutes of playtime needed to vote */
  minimumPlaytime: number;

  constructor(creator: string, row?: PollQuestionRow) {
    this.createdBy = creator;
    this.minimumPlaytime = row ? Number(row.minimum_playtime) : settings.game.pollMinimumHours * 60;
    if (row) {
      this.pollId = numOrNull(row.id);
      this.pollType = row.polltype;
      this.startDatetime = row.starttime;
      this.endDatetime = row.endtime;
      this.question = row.question;
      this.subtitle = row.subtitle;
      this.adminOnly = !!Number(row.adminonly);
      this.optionsAllowed = numOrNull(row.multiplechoiceoptions);
      this.dontShow = !!Number(row.dontshow);
      this.allowRevoting = !!Number(row.allow_revoting);
      this.pollVotes = Number(row.votes) || 0;
      this.futurePoll = !!Number(row.future);
      this.editReady = true;
    }
    polls.push(this);
  }

  /** Destroy() */
  destroy() {
    const i = polls.indexOf(this);
    if (i >= 0) polls.splice(i, 1);
  }
}

/** /datum/poll_option */
export class PollOption {
  readonly ref = newRef();
  parentPoll: PollQuestion | null = null;
  /** Table id of this option, null until the poll has been created */
  optionId: number | null = null;
  text: string | null = null;
  /** For rating polls, the lowest and highest values allowed */
  minVal: number | null = null;
  maxVal: number | null = null;
  /** Optional for rating polls, shown next to the lowest, rounded middle and highest values */
  descMin: string | null = "";
  descMid: string | null = "";
  descMax: string | null = "";
  /** Hint for statbus, not used by the game */
  defaultPercentageCalc = false;

  constructor(row?: PollOptionRow) {
    if (row) {
      this.optionId = numOrNull(row.id);
      this.text = row.text;
      this.minVal = numOrNull(row.minval);
      this.maxVal = numOrNull(row.maxval);
      this.descMin = row.descmin;
      this.descMid = row.descmid;
      this.descMax = row.descmax;
      this.defaultPercentageCalc = !!Number(row.default_percentage_calc);
    }
    pollOptions.push(this);
  }

  /** Destroy() */
  destroy() {
    if (this.parentPoll) {
      const i = this.parentPoll.options.indexOf(this);
      if (i >= 0) this.parentPoll.options.splice(i, 1);
    }
    this.parentPoll = null;
    const i = pollOptions.indexOf(this);
    if (i >= 0) pollOptions.splice(i, 1);
  }
}

/** load_poll_data(): every current and future poll and its options */
export async function loadPollData() {
  const data = await db.loadPolls();
  if (!data) return;
  for (const row of data.polls) new PollQuestion(row.creator, row);
  for (const row of data.options) {
    const option = new PollOption(row);
    const optionPollId = Number(row.pollid);
    for (const poll of polls) {
      if (poll.pollId === optionPollId) {
        poll.options.push(option);
        option.parentPoll = poll;
      }
    }
  }
}

/** The reloadpolls topic: GLOB.polls and GLOB.poll_options cut, then loaded again */
export async function reloadPollData() {
  polls.length = 0;
  pollOptions.length = 0;
  await loadPollData();
}

const locatePoll = (ref: unknown) => polls.find((q) => q.ref === ref) ?? null;
const locateOption = (ref: unknown, poll: PollQuestion) => poll.options.find((o) => o.ref === ref) ?? null;
export { locatePoll };

// ---- the player's windows ----

const pollWindow = (p: Player, id: string, html: string, width: number, height: number) =>
  p.openWindow({ id: `polls:${id}`, kind: "byond", title: id === "playerpolllist" ? "Player polls" : "Player poll", width, height, data: { html } });
const pollLink = (args: Record<string, unknown>, text: string) => `<a href='#' data-action='ui' data-ui='polls' data-act='topic' data-p='${escapeHtml(JSON.stringify(args))}'>${text}</a>`;
const formStart = (poll: PollQuestion, method = "get") => `<form action='byond://' method='${method}'>
		<input type='hidden' name='src' value='polls'>
		<input type='hidden' name='votepollref' value='${poll.ref}'>
		`;

/** handle_player_polling(): the running polls a player can vote on or has voted on */
export function handlePlayerPolling(p: Player) {
  const output = ["<div align='center'><B>Player polls</B><hr><table>"];
  for (const poll of polls) {
    if ((poll.adminOnly && !p.isAdmin()) || poll.futurePoll) continue;
    output.push(`<tr bgcolor='#e2e2e2'><td>${pollLink({ viewpoll: poll.ref }, `<b>${poll.question}</b>`)}</td></tr>`);
  }
  output.push("</table>");
  pollWindow(p, "playerpolllist", output.join(""), 500, 300);
}
/** The lobby's and the OOC tab's Show Player Polls */
export const openPolls = handlePlayerPolling;

/** poll_player(): the voting window for the poll's type */
async function pollPlayer(p: Player, poll: PollQuestion | null) {
  if (!poll) return;
  switch (poll.pollType) {
    case PollType.Option:
      return pollPlayerOption(p, poll);
    case PollType.Text:
      return pollPlayerText(p, poll);
    case PollType.Rating:
      return pollPlayerRating(p, poll);
    case PollType.Multi:
      return pollPlayerMulti(p, poll);
    case PollType.Irv:
      return pollPlayerIrv(p, poll);
  }
}

function pollHeader(poll: PollQuestion) {
  const output = [`<div align='center'><B>Player poll</B><hr><b>Question: ${poll.question}</b><br>`];
  if (poll.subtitle) output.push(`${poll.subtitle}<br>`);
  return output;
}
const runsLine = (poll: PollQuestion, runs = "Poll runs") => `<font size='2'>${runs} from <b>${poll.startDatetime}</b> until <b>${poll.endDatetime}</b></font><br>`;
const revotingLine = (poll: PollQuestion) => (poll.allowRevoting ? "<font size='2'>Revoting is enabled.</font>" : "");

/** poll_player_option(): radio buttons; as written the one voted for is given 'selected', which a radio button ignores */
async function pollPlayerOption(p: Player, poll: PollQuestion) {
  const votes = await db.pollVotesOf(poll.pollId, p.userkey);
  if (!votes) return;
  const votedOptionId = votes[0]?.optionid ?? 0;
  const output = pollHeader(poll);
  output.push(runsLine(poll), revotingLine(poll));
  const open = !votedOptionId || poll.allowRevoting;
  if (open) output.push(formStart(poll));
  output.push("<table><tr><td>");
  for (const option of poll.options) {
    output.push(`<label><input type='radio' name='voteoptionref' value='${option.ref}'`);
    if (votedOptionId && !poll.allowRevoting) output.push(" disabled");
    if (votedOptionId === option.optionId) output.push(" selected");
    output.push(`>${option.text}</label><br>`);
  }
  output.push("</td></tr></table>");
  if (open) output.push("<p><input type='submit' value='Vote'></form>");
  output.push("</div>");
  pollWindow(p, "playerpoll", output.join(""), 500, 250);
}

/** poll_player_text(): the feedback box, or the saved reply once it can't be changed */
async function pollPlayerText(p: Player, poll: PollQuestion) {
  const replyText = await db.pollReplyOf(poll.pollId, p.userkey);
  if (replyText === null) return;
  const output = pollHeader(poll);
  output.push(runsLine(poll, "Feedback gathering runs"), revotingLine(poll));
  if (!replyText || poll.allowRevoting) {
    output.push(`${formStart(poll)}<font size='2'>Please provide feedback below. You can use any letters of the English alphabet, numbers and the symbols: . , ! ? : ; -</font><br>
		<textarea name='replytext' cols='50' rows='14'>${escapeHtml(replyText)}</textarea>
		<p><input type='submit' value='Submit'></form>
		`);
  } else output.push(escapeHtml(replyText));
  output.push("</div>");
  pollWindow(p, "playerpoll", output.join(""), 500, 500);
}

/** poll_player_rating(): a dropdown per option from its lowest to highest value, the ends and middle described */
async function pollPlayerRating(p: Player, poll: PollQuestion) {
  const votes = await db.pollVotesOf(poll.pollId, p.userkey);
  if (!votes) return;
  const votedRatings = new Map<number | null, number | null>(votes.map((v) => [v.optionid, v.rating]));
  const output = pollHeader(poll);
  output.push(runsLine(poll), revotingLine(poll));
  const open = !votedRatings.size || poll.allowRevoting;
  if (open) output.push(formStart(poll));
  for (const option of poll.options) {
    const minVal = option.minVal ?? 0;
    const maxVal = option.maxVal ?? 0;
    const midVal = Math.round((maxVal + minVal) / 2);
    const selectedRating = votedRatings.get(option.optionId) ?? null;
    output.push(`<label><br>${option.text}: <select name='${option.ref}'`);
    if (votedRatings.size && !poll.allowRevoting) output.push(" disabled");
    output.push(">");
    for (let rating = minVal; rating <= maxVal; rating++) {
      output.push(`<option value='${rating}'`);
      if (selectedRating === rating) output.push(" selected");
      output.push(`>${rating}`);
      if (option.descMin && rating === minVal) output.push(` (${option.descMin})`);
      else if (option.descMid && rating === midVal) output.push(` (${option.descMid})`);
      else if (option.descMax && rating === maxVal) output.push(` (${option.descMax})`);
      output.push("</option>");
    }
    output.push("</select></label>");
  }
  if (open) output.push("<p><input type='submit' value='Submit'></form>");
  output.push("</div>");
  pollWindow(p, "playerpoll", output.join(""), 500, 500);
}

/** poll_player_multi(): checkboxes, the ones voted for checked */
async function pollPlayerMulti(p: Player, poll: PollQuestion) {
  const votes = await db.pollVotesOf(poll.pollId, p.userkey);
  if (!votes) return;
  const votedFor = votes.map((v) => v.optionid);
  const output = pollHeader(poll);
  output.push(`You can select up to ${poll.optionsAllowed} options. If you select more, the first ${poll.optionsAllowed} will be saved.<br>${runsLine(poll)}`, revotingLine(poll));
  const open = !votedFor.length || poll.allowRevoting;
  if (open) output.push(formStart(poll));
  output.push("<table><tr><td>");
  for (const option of poll.options) {
    output.push(`<label><input type='checkbox' name='${option.ref}' value='${option.optionId}'`);
    if (votedFor.length && !poll.allowRevoting) output.push(" disabled");
    if (votedFor.includes(option.optionId)) output.push(" checked");
    output.push(`>${option.text}</label><br>`);
  }
  output.push("</td></tr></table>");
  if (open) output.push("<p><input type='submit' value='Vote'></form>");
  output.push("</div>");
  pollWindow(p, "playerpoll", output.join(""), 500, 300);
}

function shuffle<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const IRV_STYLE = `#sortable { list-style-type: none; margin: 0; padding: 2em; }
		#sortable li { min-height: 1em; margin: 0px 1px 1px 1px; padding: 1px; border: 1px solid black; border-radius: 5px; background-color: white; cursor:move;}
		#sortable .sortable-placeholder-highlight { min-height: 1em; margin: 0 2px 2px 2px; padding: 2px; border: 1px dotted blue; border-radius: 5px; background-color: GhostWhite; }
		span.grippy { content: '....'; width: 10px; height: 20px; display: inline-block; overflow: hidden; line-height: 5px; padding: 3px 1px; cursor: move; vertical-align: middle; margin-top: -.7em; margin-right: .3em; font-size: 12px; font-family: sans-serif; letter-spacing: 2px; color: #cccccc; text-shadow: 1px 0 1px black; }
		span.grippy::after { content: '.. .. .. ..';}`;

/**
 * poll_player_irv(): the options to sort from most to least preferred, in the order voted or else shuffled.
 * The jQuery UI sortable is the window's data-sortable list, which fills IRVdata with the optionrefs on submit
 */
async function pollPlayerIrv(p: Player, poll: PollQuestion) {
  const votes = await db.pollVotesOf(poll.pollId, p.userkey);
  if (!votes) return;
  const votedFor = votes.map((v) => v.optionid);
  let preparedOptions: PollOption[] = [];
  // if they've already voted we use the order they voted in plus a shuffle of any options they haven't voted for, if any
  if (votedFor.length) {
    for (const voteId of votedFor) for (const option of poll.options) if (option.optionId === voteId) preparedOptions.push(option);
    const shuffleOptions = poll.options.filter((o) => !preparedOptions.includes(o));
    if (shuffleOptions.length) preparedOptions.push(...shuffle(shuffleOptions));
  } else preparedOptions = shuffle(poll.options);
  const output = [`<html><head><meta http-equiv='Content-Type' content='text/html; charset=UTF-8'>
	<style>
		${IRV_STYLE}
	</style>
	</head>
	<body>
	<div align='center'><B>Player poll</B><hr><b>Question: ${poll.question}</b><br>`];
  if (poll.subtitle) output.push(`${poll.subtitle}<br>`);
  output.push(runsLine(poll), revotingLine(poll));
  output.push("Please sort the options in the order of <b>most preferred</b> to <b>least preferred</b><br></div>");
  const open = !votedFor.length || poll.allowRevoting;
  if (open) output.push(`${formStart(poll, "POST")}<input type='hidden' name='IRVdata' id='IRVdata'>
		`);
  output.push("<div id='ballot' class='center'><b><center>Most Preferred</center></b><ol id='sortable' class='rankings' style='padding:0px' data-sortable='IRVdata' data-sortable-attr='optionref'>");
  for (const option of preparedOptions) output.push(`<li optionref='${option.ref}' class='ranking'><span class='grippy'></span> ${option.text}</li>\n`);
  output.push("</ol><b><center>Least Preferred</center></b><br>");
  if (open) output.push("<p><input type='submit' value='Vote'></form>");
  output.push("</div>");
  pollWindow(p, "playerpoll", output.join(""), 500, 500);
}

// ---- voting ----

/**
 * vote_on_poll_handler(): checks the poll is still running and whether the player has voted before, then saves the vote.
 * The vote count goes up for a first vote
 */
async function voteOnPollHandler(p: Player, poll: PollQuestion | null, hrefList: Record<string, unknown>) {
  if (!poll || !hrefList) return;
  let adminRank: string;
  if (p.isAdmin()) adminRank = p.rank ?? "Player";
  else {
    if (poll.adminOnly) return;
    adminRank = "Player";
  }
  // vm/station: the poll's playtime requirement
  const have = p.livingMinutes + p.ghostMinutes;
  if (have < poll.minimumPlaytime && !p.isAdmin()) {
    p.toChat(`<span class='warning'>You need ${Math.ceil((poll.minimumPlaytime - have) / 60)} more hour(s) of playtime to vote in polls.</span>`);
    return;
  }
  const sqlPollId = poll.pollId;
  const validate = await db.validatePollVote(sqlPollId, p.userkey, poll.pollType === PollType.Text);
  if (!validate) return;
  // triple state return: no row returned if poll isn't running, null if no vote found, otherwise the vote id
  if (!validate.running) {
    p.toChat("<span class='danger'>Selected poll is not open.</span>");
    return;
  }
  const voteId = validate.voteId;
  if (voteId && !poll.allowRevoting) {
    p.toChat("<span class='danger'>Poll revoting is disabled and you've already replied to this poll.</span>");
    return;
  }
  let voteSuccess = false;
  switch (poll.pollType) {
    case PollType.Option:
      voteSuccess = await voteOnPollOption(p, poll, hrefList, adminRank, sqlPollId, voteId);
      break;
    case PollType.Text:
      voteSuccess = await voteOnPollText(p, hrefList, adminRank, sqlPollId, voteId);
      break;
    case PollType.Rating:
      voteSuccess = await voteOnPollRating(p, poll, hrefList, adminRank, sqlPollId);
      break;
    case PollType.Multi:
      voteSuccess = await voteOnPollMulti(p, poll, hrefList, adminRank, sqlPollId);
      break;
    case PollType.Irv:
      voteSuccess = await voteOnPollIrv(p, poll, hrefList, adminRank, sqlPollId);
      break;
  }
  if (voteSuccess) {
    if (!voteId) poll.pollVotes++;
    p.toChat("<span class='notice'>Vote successful.</span>");
    void refreshNewPolls(p);
  }
}

/** vote_on_poll_option() */
async function voteOnPollOption(p: Player, poll: PollQuestion, hrefList: Record<string, unknown>, adminRank: string, sqlPollId: number | null, voteId: number | null) {
  const option = locateOption(hrefList.voteoptionref, poll);
  if (!option) {
    p.toChat("<span class='danger'>No option was selected.</span>");
    return false;
  }
  return db.insertPollVotes([{ id: voteId, pollid: sqlPollId, optionid: option.optionId, userkey: p.userkey, ip: p.ip, adminrank: adminRank, rating: null }], true);
}

/** vote_on_poll_text() */
async function voteOnPollText(p: Player, hrefList: Record<string, unknown>, adminRank: string, sqlPollId: number | null, voteId: number | null) {
  const replyText = typeof hrefList.replytext === "string" ? hrefList.replytext : "";
  if (!replyText || replyText.length > 2048) {
    p.toChat("<span class='danger'>The text you entered was blank or too long. Please correct the text and submit again.</span>");
    return false;
  }
  return db.savePollReply({ id: voteId, pollid: sqlPollId, userkey: p.userkey, ip: p.ip, replytext: replyText, adminrank: adminRank });
}

/** The href_list after href_list.Cut(1,3): the first two values aren't options */
const optionEntries = (hrefList: Record<string, unknown>) => Object.entries(hrefList).slice(2);

/** vote_on_poll_rating(): each rating saved over the player's earlier vote for that option */
async function voteOnPollRating(p: Player, poll: PollQuestion, hrefList: Record<string, unknown>, adminRank: string, sqlPollId: number | null) {
  const existing = await db.pollVotesOf(sqlPollId, p.userkey);
  if (!existing) return false;
  const votes = new Map(existing.map((v) => [v.optionid, v.id]));
  const sqlVotes: PollVoteSave[] = [];
  for (const [h, value] of optionEntries(hrefList)) {
    const option = locateOption(h, poll);
    // a runtime on the missing option, as written, before anything is saved
    if (!option) return false;
    sqlVotes.push({ id: votes.get(option.optionId) ?? null, pollid: sqlPollId, optionid: option.optionId, userkey: p.userkey, ip: p.ip, adminrank: adminRank, rating: numOrNull(value) });
  }
  void (await db.insertPollVotes(sqlVotes, true));
  return true;
}

/** vote_on_poll_multi(): the player's votes deleted and the first options_allowed choices saved */
async function voteOnPollMulti(p: Player, poll: PollQuestion, hrefList: Record<string, unknown>, adminRank: string, sqlPollId: number | null) {
  const entries = Object.keys(hrefList).length > 2 ? optionEntries(hrefList) : Object.entries(hrefList);
  if (Object.keys(hrefList).length <= 2) p.toChat("<span class='danger'>No options were selected.</span>");
  const sqlVotes: PollVoteSave[] = [];
  let voteCount = 0;
  for (const [h] of entries) {
    if (voteCount === poll.optionsAllowed) {
      p.toChat(`<span class='danger'>Allowed option count exceeded, only the first ${poll.optionsAllowed} selected options have been saved.</span>`);
      break;
    }
    voteCount++;
    const option = locateOption(h, poll);
    if (!option) return false;
    sqlVotes.push({ id: null, pollid: sqlPollId, optionid: option.optionId, userkey: p.userkey, ip: p.ip, adminrank: adminRank, rating: null });
  }
  // with revoting and poll editing a poll can come to allow fewer choices than a player has voted for, so all their votes are deleted and re-inserted
  if (!(await db.deletePollVotesOf(sqlPollId, p.userkey))) return false;
  void (await db.insertPollVotes(sqlVotes));
  return true;
}

/** vote_on_poll_irv(): the ordering saved as votes in id order */
async function voteOnPollIrv(p: Player, poll: PollQuestion, hrefList: Record<string, unknown>, adminRank: string, sqlPollId: number | null) {
  const votelist = typeof hrefList.IRVdata === "string" ? hrefList.IRVdata.split(",") : [];
  if (!votelist.length) p.toChat("<span class='danger'>No ordering data found. Please try again or contact an administrator.</span>");
  const sqlVotes: PollVoteSave[] = [];
  for (const o of votelist) {
    const option = locateOption(o, poll);
    if (!option) return false;
    sqlVotes.push({ id: null, pollid: sqlPollId, optionid: option.optionId, userkey: p.userkey, ip: p.ip, adminrank: adminRank, rating: null });
  }
  // IRV results are calculated in id order, so all of a player's votes are deleted first
  if (!(await db.deletePollVotesOf(sqlPollId, p.userkey))) return false;
  void (await db.insertPollVotes(sqlVotes));
  return true;
}

// new_player/Topic()'s showpoll, viewpoll and votepollref
registerUI("polls", async (p, action, params) => {
  if (action !== "topic") return;
  if (params.showpoll) return handlePlayerPolling(p);
  if (params.viewpoll) await pollPlayer(p, locatePoll(params.viewpoll));
  if (params.votepollref) await voteOnPollHandler(p, locatePoll(params.votepollref), params);
});

// ---- the lobby's (NEW!) ----

const newPolls = new WeakMap<Player, boolean>();
/** Whether the lobby's Show Player Polls is marked (NEW!); undefined hides it, as for guests */
export function newPollsOf(p: Player): boolean | undefined {
  return newPolls.get(p);
}
/** new_player_panel()'s query_get_new_polls, the lobby sent again when it changes */
export async function refreshNewPolls(p: Player) {
  // IsGuestKey()
  if (/^Guest-\d+$/.test(p.key)) return;
  const fresh = await db.hasNewPolls(p.userkey, p.isAdmin());
  if (fresh === null) return;
  const was = newPolls.get(p);
  newPolls.set(p, fresh);
  if (was !== fresh && p.inLobby && p.connected) p.send(S2C.lobby, SSticker.lobbyPacket(p));
}
