// poll_management.dm: the poll list and management panels, the option panel, and saving and deleting polls and options
import type { Player } from "../net/player";
import { db, PollType } from "../database/db";
import { settings } from "../config";
import { log, LogCategory } from "../log";
import { addVerb } from "../game/verbs";
import { messageAdminsHtml } from "../game/announce";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { polls, pollOptions, PollQuestion, PollOption, reloadPollData } from "../game/polls";
import { keyNameOf } from "./ahelp";
import { holderTopicHandlers } from "./topic";
import { holderHref } from "./player_panel";
import { R_POLL } from "./rights";
import { hrefTokenFormField } from "./holder";

const A = (args: Record<string, unknown>, text: string) => `<a ${holderHref(args)}>${text}</a>`;
const PLACEHOLDER_DATETIME = "YYYY-MM-DD HH:MM:SS";

/** html/admin/admin_panels.css */
const ADMIN_PANELS_CSS = `.column { float: left; flex-wrap: wrap; }
.left { width: 280px; }
.spacer { margin-left: 100px; }
.row { content: ''; display: table; clear: both; }
.inputbox { position: absolute; top: 0px; left: 4px; width: 14px; height: 14px; background: #e6e6e6; }
.select { position: relative; display: inline-block; }
.hidden { display: none; }
.textbox { resize: none; min-height: 40px; width: 340px; }
.inputlabel { position: relative; display: inline; cursor: pointer; padding-left: 20px; }`;
/** html/admin/admin_panels_css3.css, only for tgui_fancy */
const ADMIN_PANELS_CSS3 = `.inputlabel input { position: absolute; z-index: -1; opacity: 0; }
.radio .inputbox { border-radius: 50%; }
.inputlabel:hover input ~ .inputbox { background: #b4b4b4; }
.inputlabel input:checked ~ .inputbox { background: #2196F3; }
.inputlabel:hover input:not([disabled]):checked ~ .inputbox{ background: #0a6ebd; }
.inputlabel input:disabled ~ .inputbox { pointer-events: none; background: #838383; }
.inputbox:after { position: absolute; display: none; content: ''; }
.inputlabel input:checked ~ .inputbox:after { display: block; }
.checkbox .inputbox:after { top: 1px; left: 5px; width: 3px; height: 9px; transform: rotate(45deg); border: solid #fff; border-width: 0 2px 2px 0; }
.radio .inputbox:after { top: 4px; left: 4px; width: 6px; height: 6px; border-radius: 50%; background: #fff; }`;

const panelStyles = (p: Player) => `<style>${ADMIN_PANELS_CSS}${p.prefs.tguiFancy ? `\n${ADMIN_PANELS_CSS3}` : ""}</style>`;
/** BYOND's "[x]" of null */
const t = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** poll_list_panel(): every current and future poll with its edit and delete links */
export function pollListPanel(p: Player) {
  const output = [`Current and future polls<br>Note when editing polls or their options changes are not saved until you press Submit Poll.<br>${A({ newpoll: 1 }, "New Poll")}${A({ reloadpolls: 1 }, "Reload Polls")}<hr>`];
  for (const poll of polls) {
    output.push(`${t(poll.question)}
		${A({ editpoll: poll.ref }, " Edit")}
		${A({ deletepoll: poll.ref }, " Delete")}
		`);
    if (poll.subtitle) output.push(`<br>${poll.subtitle}`);
    output.push(`<br>${poll.futurePoll ? "Starts" : "Started"} at ${t(poll.startDatetime)} | Ends at ${t(poll.endDatetime)}`);
    if (poll.adminOnly) output.push(" | Admin only");
    if (poll.dontShow) output.push(" | Hidden from tracking until complete");
    output.push(` | ${poll.pollVotes} players have ${poll.pollType === PollType.Text ? "responded" : "voted"}<hr style='background:#000000; border:0; height:3px'>`);
  }
  p.openWindow({ id: "holder:plpanel", kind: "byond", title: "Poll list Panel", width: 700, height: 400, data: { html: output.join("") } });
}

/** poll_management_panel(): creating a poll or editing its parameters, with its options */
export function pollManagementPanel(p: Player, poll: PollQuestion | null = null) {
  const sel = (type: PollType) => (poll?.pollType === type ? " selected" : "");
  const intervalSel = (i: string) => (poll?.interval === i ? " selected" : "");
  const output = [`<form method='get' action='byond://'>${hrefTokenFormField()}`];
  output.push(`<input type='hidden' name='src' value='holder'>Poll type
	<div class="select">
		<select name='polltype' ${poll ? " disabled" : ""}>
			<option value='${PollType.Option}'${sel(PollType.Option)}>Single Option</option>
			<option value='${PollType.Text}'${sel(PollType.Text)}>Text Reply</option>
			<option value='${PollType.Rating}'${sel(PollType.Rating)}>Rating</option>
			<option value='${PollType.Multi}'${sel(PollType.Multi)}>Multiple Choice</option>
			<option value='${PollType.Irv}'${sel(PollType.Irv)}>Instant Runoff</option>
		</select>
	</div>
	Question
	<input type='text' name='question' size='34' value='${t(poll?.question)}'>
	Multiple-choice options allowed
	<input type='text' name='optionsallowed' size='2' value='${t(poll?.optionsAllowed)}'>
	<br>
	<label class='inputlabel checkbox'>
		Admin only
		<input type='checkbox' id='adminonly' name='adminonly' value='1'${poll?.adminOnly ? " checked" : ""}>
		<div class='inputbox'></div>
	</label>
	<label class='inputlabel checkbox'>
		Hide results before completion
		<input type='checkbox' id='dontshow' name='dontshow' value='1'${poll?.dontShow ? " checked" : ""}>
		<div class='inputbox'></div>
	</label>
	<label class='inputlabel checkbox'>
		Allow re-voting
		<input type='checkbox' id='allowrevoting' name='allowrevoting' value='1'${poll?.allowRevoting ? " checked" : ""}>
		<div class='inputbox'></div>
	</label>
	<br>
	<div class='row'>
		<div class='column left'>
			Duration
			<br>
			<label class='inputlabel radio'>
				Run for
				<input type='radio' id='runfor' name='radioduration' value='runfor'${poll?.interval ? " checked" : ""}>
				<div class='inputbox'></div>
			</label>
			<input type='text' name='duration' size='7'${poll?.interval ? ` value='${t(poll?.duration)}''` : ""}'>
			<div class="select">
				<select name='durationtype'>
					<option value='SECOND'${intervalSel("SECOND")}>Seconds</option>
					<option value='MINUTE'${intervalSel("MINUTE")}>Minutes</option>
					<option value='HOUR'${intervalSel("HOUR")}>Hours</option>
					<option value='DAY'${!poll?.interval || poll?.interval === "DAY" ? " selected" : ""}>Days</option>
					<option value='WEEK'${intervalSel("WEEK")}>Weeks</option>
					<option value='MONTH'${intervalSel("MONTH")}>Months</option>
					<option value='YEAR'${intervalSel("YEAR")}>Years</option>
				</select>
			</div>
			<br>
			<label class='inputlabel radio'>
				Run until
				<input type='radio' id='rununtil' name='radioduration' value='rununtil' ${!poll?.interval ? " checked" : ""}>
				<div class='inputbox'></div>
			</label>
			<input type='text' name='enddatetimetext' size='24' value='${poll?.endDatetime ? t(poll.endDatetime) : PLACEHOLDER_DATETIME}'>
		</div>
		<div class='column'>
			Start
			<br>
			<label class='inputlabel radio'>
				Now
				<input type='radio' id='startnow' name='radiostart' value='startnow'${!poll?.startDatetime ? " checked" : ""}>
				<div class='inputbox'></div>
			</label>
			</div>
			<br>
			<label class='inputlabel radio'>
				At datetime
				<input type='radio' id='startdatetime' name='radiostart' value='startdatetime'${poll?.startDatetime ? " checked" : ""}>
				<div class='inputbox'></div>
			</label>
			<input type='text' name='startdatetimetext' size='24' value='${poll?.startDatetime ? t(poll.startDatetime) : PLACEHOLDER_DATETIME}'>
		</div></div>
		<div class='row'>
		<div class='column left'>
			Subtitle (Optional)
			<br>
			<textarea class='textbox' name='subtitle'>${t(poll?.subtitle)}</textarea>
		</div>
		<div class='column spacer'>
		`);
  let optionCount = 0;
  if (!poll) {
    output.push(`<input type='hidden' name='initializepoll' value='1'>
		<input type='submit' value='Initialize Question'>
		</div></div>
		</form>
		<hr>
		First enter the poll question details and press Initialize Question.
		<br>
		Then add poll options and press Submit Poll to save and create the question and options. No options are required for Text Reply polls.
		<br>
		<a href='${t(settings.links.wiki)}/Guide_to_poll_types'>Which poll type should I use?</a>
		`);
  } else {
    output.push(`<input type='hidden' name='submitpoll' value='${poll.ref}'><input type='submit' value='Submit poll'>`);
    if (poll.editReady) {
      output.push(`<label class='inputlabel checkbox'>Clear votes on edit
			<input type='checkbox' id='clearvotesedit' name='clearvotesedit' value='1' checked>
			<div class='inputbox'></div>
			</label></form>
			<br>
			`);
      if (poll.pollType === PollType.Text) output.push(`${A({ clearpollvotes: poll.ref }, "Clear poll responses")} ${poll.pollVotes} players have responded`);
      else output.push(`${A({ clearpollvotes: poll.ref }, "Clear poll votes")} ${poll.pollVotes} players have voted`);
    }
    if (poll.pollType === PollType.Text) output.push("</div></div>");
    else {
      output.push(`</div></div><hr>${A({ addpolloption: poll.ref }, "Add Option")}<br>`);
      for (const option of poll.options) {
        optionCount++;
        output.push(`Option ${optionCount}
					${A({ editpolloption: option.ref, parentpoll: poll.ref }, " Edit")}
					${A({ deletepolloption: option.ref }, " Delete")}
					<br>${t(option.text)}
					`);
        if (poll.pollType === PollType.Rating) {
          output.push(`<br>Minimum value: ${t(option.minVal)} | Maximum value: ${t(option.maxVal)}
						<br>Minimum description: ${t(option.descMin)}
						<br>Middle description: ${t(option.descMid)}
						<br>Maximum description: ${t(option.descMax)}
						`);
        }
        output.push("<hr style='background:#000000; border:0; height:3px'>");
      }
    }
  }
  p.openWindow({ id: "holder:pmpanel", kind: "byond", title: "Poll Management Panel", width: 780, height: 640, data: { html: `${panelStyles(p)}${output.join("")}` } });
}

const str = (v: unknown) => (typeof v === "string" ? v : Array.isArray(v) ? String(v[0] ?? "") : v === undefined || v === null ? "" : String(v));
/** text2num() */
const text2num = (v: unknown): number | null => {
  const s = str(v).trim();
  if (!s) return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
};

/**
 * poll_parse_href(): the management panel's form read into the poll, a new one created if needed, then saved on Submit Poll.
 * Errors leave the edits made so far in place, and a new poll with errors is deleted
 */
async function pollParseHref(p: Player, hrefList: Record<string, unknown>, poll: PollQuestion | null = null) {
  if (!p.checkRights(R_POLL)) return;
  const errorState: string[] = [];
  let newPoll = false;
  let clearVotes = false;
  let submitReady = false;
  if (!poll) {
    poll = new PollQuestion(p.userkey);
    newPoll = true;
  }
  if (newPoll) poll.pollType = str(hrefList.polltype) as PollType;
  switch (str(hrefList.radioduration)) {
    case "runfor":
      poll.duration = text2num(hrefList.duration);
      poll.interval = str(hrefList.durationtype) || null;
      break;
    case "rununtil":
      if (str(hrefList.enddatetimetext) !== PLACEHOLDER_DATETIME) {
        poll.duration = str(hrefList.enddatetimetext) || null;
        if (newPoll) poll.endDatetime = poll.duration;
      }
      break;
  }
  if (!poll.duration) errorState.push("No duration was provided.");
  switch (str(hrefList.radiostart)) {
    case "startnow":
      poll.startDatetime = null;
      break;
    case "startdatetime":
      if (str(hrefList.startdatetimetext) && str(hrefList.startdatetimetext) !== PLACEHOLDER_DATETIME) poll.startDatetime = str(hrefList.startdatetimetext);
      else errorState.push("Start datetime was selected but none was provided.");
      break;
  }
  if (str(hrefList.question)) poll.question = str(hrefList.question);
  else errorState.push("No question was provided.");
  poll.subtitle = hrefList.subtitle === undefined ? null : str(hrefList.subtitle);
  poll.adminOnly = !!hrefList.adminonly;
  poll.dontShow = !!hrefList.dontshow;
  poll.allowRevoting = !!hrefList.allowrevoting;
  if (hrefList.clearvotesedit) clearVotes = true;
  if (hrefList.submitpoll) submitReady = true;
  if (poll.pollType === PollType.Multi) {
    const allowed = text2num(hrefList.optionsallowed);
    if (allowed) {
      poll.optionsAllowed = allowed;
      if (poll.optionsAllowed === 1) errorState.push("Multiple choice polls require more than one option allowed, use a standard option poll for singlular voting.");
      if (poll.optionsAllowed < 0) errorState.push("Multiple choice options allowed cannot be negative.");
    } else errorState.push("Multiple choice poll was selected but no number of allowed options was provided.");
  }
  if (submitReady && poll.pollType !== PollType.Text && !poll.options.length) errorState.push("This poll type requires at least one option.");
  if (errorState.length) {
    if (poll.editReady) p.toChat(`<span class='danger'>Not all edits were applied because the following errors were present:\n${errorState.join("\n")}</span>`);
    else {
      p.toChat(`<span class='danger'>Poll not ${newPoll ? "initialized" : "submitted"} because the following errors were present:\n${errorState.join("\n")}</span>`);
      if (newPoll) poll.destroy();
    }
    return;
  }
  if (submitReady) {
    // if the poll is new it will need its options inserted for the first time
    const inDb = poll.editReady;
    await savePollData(p, poll, clearVotes);
    if (!inDb) await saveAllOptions(p, poll);
  }
  pollManagementPanel(p, poll);
}

/** delete_poll(): the poll, its options, votes and replies marked deleted, then its datums deleted */
async function deletePoll(p: Player, poll: PollQuestion) {
  if (!p.checkRights(R_POLL)) return;
  if (!(await db.deletePoll(poll.pollId))) return;
  for (const option of [...poll.options]) option.destroy();
  poll.destroy();
}

/** save_poll_data(): the poll inserted or updated, then its id, start and end times read back */
async function savePollData(p: Player, poll: PollQuestion, clearVotes: boolean) {
  if (!p.checkRights(R_POLL)) return;
  const newPoll = !poll.pollId;
  if (poll.pollType !== PollType.Multi) poll.optionsAllowed = null;
  const kn = keyNameOf(p, false);
  const kna = keyNameOf(p, true);
  const saved = await db.savePoll({
    id: poll.pollId, polltype: poll.pollType as PollType, start: poll.startDatetime, duration: poll.duration, interval: poll.interval,
    question: poll.question ?? "", subtitle: poll.subtitle, adminonly: poll.adminOnly ? 1 : 0, multiplechoiceoptions: poll.optionsAllowed,
    createdbyUserkey: poll.createdBy, createdbyIp: p.ip, dontshow: poll.dontShow ? 1 : 0, allowRevoting: poll.allowRevoting ? 1 : 0, minimumPlaytime: poll.minimumPlaytime,
  });
  if (!saved) return;
  poll.pollId ??= saved.id;
  poll.startDatetime = saved.starttime;
  poll.endDatetime = saved.endtime;
  poll.futurePoll = !!saved.future;
  if (clearVotes) await clearPollVotes(p, poll);
  poll.editReady = true;
  const msg = `has ${newPoll ? "created a new" : "edited a"}${poll.adminOnly ? " admin only" : ""} server poll. Question: ${poll.question}`;
  log(poll.adminOnly ? LogCategory.AdminPrivate : LogCategory.Admin, `${kn} ${msg}`);
  messageAdminsHtml(`${kna} ${msg}`);
}

/** save_all_options(): each option saved in turn for its id */
async function saveAllOptions(p: Player, poll: PollQuestion) {
  for (const option of poll.options) await saveOption(p, option);
}

/** clear_poll_votes() */
async function clearPollVotes(p: Player, poll: PollQuestion) {
  if (!p.checkRights(R_POLL)) return;
  if (!(await db.clearPollVotes(poll.pollId, poll.pollType === PollType.Text))) return;
  poll.pollVotes = 0;
  p.toChat(`<span class='danger'>Poll ${poll.pollType === PollType.Text ? "responses" : "votes"} cleared.</span>`);
}

/** poll_option_panel(): creating an option or editing it */
function pollOptionPanel(p: Player, poll: PollQuestion | null, option: PollOption | null = null) {
  // as written, a missing poll is a runtime on poll.question
  if (!poll) return;
  const output = [`<form method='get' action='byond://'>${hrefTokenFormField()}`];
  output.push(`<input type='hidden' name='src' value='holder'>	Option for poll ${t(poll.question)}
	<br>
	<textarea class='textbox' name='optiontext'>${t(option?.text)}</textarea>
	<br>
	`);
  if (poll.pollType === PollType.Rating) {
    output.push(`Minimum value
		<input type='text' name='minval' size='3' value='${t(option?.minVal)}'>
		Maximum Value
		<input type='text' name='maxval' size='3' value='${t(option?.maxVal)}'>
		<div class='row'>
			<div class='column left'>
				<label class='inputlabel checkbox'>Minimum description
				<input type='checkbox' id='descmincheck' name='descmincheck' value='1'${option?.descMin ? " checked" : ""}>
				<div class='inputbox'></div></label>
				<br>
				<label class='inputlabel checkbox'>Middle description
				<input type='checkbox' id='descmidcheck' name='descmidcheck' value='1'${option?.descMid ? " checked" : ""}>
				<div class='inputbox'></div></label>
				<br>
				<label class='inputlabel checkbox'>Maximum description
				<input type='checkbox' id='descmaxcheck' name='descmaxcheck' value='1'${option?.descMax ? " checked" : ""}>
				<div class='inputbox'></div></label>
			</div>
			<div class='column'>
				<input type='text' name='descmintext' size='26' value='${t(option?.descMin)}'>
				<br>
				<input type='text' name='descmidtext' size='26' value='${t(option?.descMid)}'>
				<br>
				<input type='text' name='descmaxtext' size='26' value='${t(option?.descMax)}'>
			</div>
		</div>
		`);
  }
  output.push(`<label class='inputlabel checkbox'>Include option in poll's results percentage calculation
	<input type='checkbox' id='defpercalc' name='defpercalc' value='1'${option?.defaultPercentageCalc ? " checked" : ""}>
	<div class='inputbox'></div></label><br>
	<input type='hidden' name='submitoption' value='${option?.ref ?? "[0x0]"}'>
	<input type='hidden' name='submitoptionpoll' value='${poll.ref}'>
	<input type='submit' value='Add option'>
	`);
  const panelHeight = poll.pollType === PollType.Rating ? 320 : 180;
  p.openWindow({ id: "holder:popanel", kind: "byond", title: "Poll Option Panel", width: 370, height: panelHeight, data: { html: `${panelStyles(p)}${output.join("")}` } });
}

const INT_MAX = 2147483647;
/** poll_option_parse_href(): the option panel's form read into the option, a new one added to the poll, saved straight away if the poll is */
async function pollOptionParseHref(p: Player, hrefList: Record<string, unknown>, poll: PollQuestion | null, option: PollOption | null) {
  if (!p.checkRights(R_POLL)) return;
  if (!poll) return;
  const errorState: string[] = [];
  let newOption = false;
  if (!option) {
    option = new PollOption();
    newOption = true;
  }
  if (str(hrefList.optiontext)) option.text = str(hrefList.optiontext);
  else errorState.push("No option text was provided.");
  option.defaultPercentageCalc = !!hrefList.defpercalc;
  if (poll.pollType === PollType.Rating) {
    let valueInRange = text2num(hrefList.minval);
    if (str(hrefList.minval)) {
      if (valueInRange !== null && valueInRange >= -INT_MAX && valueInRange <= INT_MAX) option.minVal = valueInRange;
      else errorState.push("Minimum value out of range.");
    } else errorState.push("No minimum value was provided.");
    valueInRange = text2num(hrefList.maxval);
    if (str(hrefList.maxval)) {
      if (valueInRange !== null && valueInRange >= -INT_MAX && valueInRange <= INT_MAX) {
        if (valueInRange < (option.minVal ?? 0)) errorState.push("Maximum value is less than minimum value.");
        else option.maxVal = valueInRange;
      } else errorState.push("Maximum value out of range.");
    } else errorState.push("No maximum value was provided.");
    if (hrefList.descmincheck) {
      if (str(hrefList.descmintext)) option.descMin = str(hrefList.descmintext);
      else errorState.push("Minimum value description was selected but not provided.");
    } else option.descMin = null;
    if (hrefList.descmidcheck) {
      if (str(hrefList.descmidtext)) option.descMid = str(hrefList.descmidtext);
      else errorState.push("Middle value description was selected but not provided.");
    } else option.descMid = null;
    if (hrefList.descmaxcheck) {
      if (str(hrefList.descmaxtext)) option.descMax = str(hrefList.descmaxtext);
      else errorState.push("Maximum value description was selected but not provided.");
    } else option.descMax = null;
  }
  if (errorState.length) {
    if (newOption) {
      p.toChat(`<span class='danger'>Option not added because the following errors were present:\n${errorState.join("\n")}</span>`);
      option.destroy();
    } else p.toChat(`<span class='danger'>Not all edits were applied because the following errors were present:\n${errorState.join("\n")}</span>`);
    return;
  }
  if (newOption) {
    poll.options.push(option);
    option.parentPoll = poll;
  }
  if (poll.editReady) await saveOption(p, option);
  pollManagementPanel(p, poll);
}

/** save_option(): the option inserted or updated, the rating columns only for a rating poll */
async function saveOption(p: Player, option: PollOption) {
  if (!p.checkRights(R_POLL)) return;
  const parent = option.parentPoll;
  if (!parent || parent.pollId === null) return;
  const id = await db.savePollOption({
    id: option.optionId, pollid: parent.pollId, text: option.text ?? "", defaultPercentageCalc: option.defaultPercentageCalc ? 1 : 0,
    rating: parent.pollType === PollType.Rating ? { minval: option.minVal, maxval: option.maxVal, descmin: option.descMin, descmid: option.descMid, descmax: option.descMax } : undefined,
  });
  if (id === null) return;
  option.optionId ??= id;
}

/** delete_option(): the option and its votes marked deleted, then its datum; the poll it belonged to */
async function deleteOption(p: Player, option: PollOption): Promise<PollQuestion | null> {
  if (!p.checkRights(R_POLL)) return null;
  const parent = option.parentPoll;
  if (option.optionId !== null) {
    if (!(await db.deletePollOption(option.optionId))) return parent;
  }
  option.destroy();
  return parent;
}

const locatePoll = (ref: unknown) => polls.find((q) => q.ref === str(ref)) ?? null;
const locateOption = (ref: unknown) => pollOptions.find((o) => o.ref === str(ref)) ?? null;

// topic.dm's poll keys
holderTopicHandlers.push(async (p, href) => {
  if (href.reloadpolls) {
    await reloadPollData();
    pollListPanel(p);
  } else if (href.newpoll) pollManagementPanel(p);
  else if (href.editpoll) pollManagementPanel(p, locatePoll(href.editpoll));
  else if (href.deletepoll) {
    const poll = locatePoll(href.deletepoll);
    if (poll) await deletePoll(p, poll);
    pollListPanel(p);
  } else if (href.initializepoll) await pollParseHref(p, href);
  else if (href.submitpoll) await pollParseHref(p, href, locatePoll(href.submitpoll));
  else if (href.clearpollvotes) {
    const poll = locatePoll(href.clearpollvotes);
    if (!poll) return true;
    await clearPollVotes(p, poll);
    pollManagementPanel(p, poll);
  } else if (href.addpolloption) pollOptionPanel(p, locatePoll(href.addpolloption));
  else if (href.editpolloption) pollOptionPanel(p, locatePoll(href.parentpoll), locateOption(href.editpolloption));
  else if (href.deletepolloption) {
    const option = locateOption(href.deletepolloption);
    if (!option) return true;
    pollManagementPanel(p, await deleteOption(p, option));
  } else if (href.submitoption) await pollOptionParseHref(p, href, locatePoll(href.submitoptionpoll), locateOption(href.submitoption));
  else return false;
  return true;
});

/** poll_panel(): Server Poll Management */
function pollPanel(p: Player) {
  if (!p.checkRights(R_POLL)) return;
  pollListPanel(p);
  SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, "Server Poll Management");
}
addVerb({ name: "poll_panel", label: "Server Poll Management", category: "Admin", rights: R_POLL, run: (p) => pollPanel(p) });
