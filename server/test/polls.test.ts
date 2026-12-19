// Server Poll Management and the player poll windows: creating, editing and deleting polls and options, and voting in every poll type
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("poll management and player polls", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { playersByUserkey } = await import("../src/net/room");
  const { holderTopic } = await import("../src/admin/topic");
  const { handleUIAction } = await import("../src/game/ui");
  const { runVerb } = await import("../src/game/verbs");
  const { polls, handlePlayerPolling, reloadPollData, refreshNewPolls, newPollsOf } = await import("../src/game/polls");
  const { db, PollType } = await import("../src/database/db");
  await bootGame();

  const mk = (userkey: string, rank: string | null) => {
    const p: any = new Player(userkey, userkey, `id_${userkey}`, null, rank as any);
    p.chat = [] as string[];
    p.windows = [] as any[];
    p.toChat = (m: string) => p.chat.push(m);
    p.openWindow = (w: any) => p.windows.push(w);
    p.updateWindow = () => {};
    p.send = () => {};
    p.sendSound = () => {};
    p.queueHud = () => {};
    world.players.add(p);
    playersByUserkey.set(userkey, p);
    return p;
  };
  const admin = mk("ckpolladmin", "superadmin");
  const bob = mk("ckpollbob", null);
  const lastWin = (p: any) => p.windows[p.windows.length - 1];
  const uniq = `${Date.now()}`;

  // the verb opens the list panel, New Poll the management panel
  runVerb(admin, "poll_panel", {});
  assert.equal(lastWin(admin).id, "holder:plpanel");
  await holderTopic(admin, { newpoll: 1 });
  assert.equal(lastWin(admin).id, "holder:pmpanel");
  assert.match(lastWin(admin).data.html, /Initialize Question/);

  const base = (question: string, type: string, extra: Record<string, unknown> = {}) => ({ src: "holder", polltype: type, question, optionsallowed: "", radioduration: "runfor", duration: "1", durationtype: "DAY", enddatetimetext: "YYYY-MM-DD HH:MM:SS", radiostart: "startnow", startdatetimetext: "YYYY-MM-DD HH:MM:SS", subtitle: "", ...extra });
  const createPoll = async (question: string, type: string, options: Record<string, unknown>[], extra: Record<string, unknown> = {}) => {
    await holderTopic(admin, { ...base(question, type, extra), initializepoll: "1" });
    const poll = polls.find((q) => q.question === question)!;
    assert.ok(poll, `initialized ${question}: ${admin.chat.slice(-1)}`);
    for (const o of options) {
      await holderTopic(admin, { addpolloption: poll.ref });
      assert.equal(lastWin(admin).id, "holder:popanel");
      await holderTopic(admin, { src: "holder", ...o, submitoption: "[0x0]", submitoptionpoll: poll.ref });
    }
    await holderTopic(admin, { ...base(question, type, extra), submitpoll: poll.ref });
    return poll;
  };

  // errors: no question, and a single option multiple choice; a new poll with errors is deleted
  const before = polls.length;
  await holderTopic(admin, { ...base("", PollType.Option), initializepoll: "1" });
  assert.ok(admin.chat.some((m: string) => m.includes("Poll not initialized") && m.includes("No question was provided.")));
  await holderTopic(admin, { ...base("multi bad", PollType.Multi, { optionsallowed: "1" }), initializepoll: "1" });
  assert.ok(admin.chat.some((m: string) => m.includes("require more than one option allowed")));
  assert.equal(polls.length, before);

  // submitting without options refuses, then with them it's saved and the admins told
  await holderTopic(admin, { ...base(`Option ${uniq}`, PollType.Option), initializepoll: "1" });
  const pre = polls.find((q) => q.question === `Option ${uniq}`)!;
  await holderTopic(admin, { ...base(`Option ${uniq}`, PollType.Option), submitpoll: pre.ref });
  assert.ok(admin.chat.some((m: string) => m.includes("This poll type requires at least one option.")));
  assert.equal(pre.pollId, null);
  pre.destroy();
  const option = await createPoll(`Option ${uniq}`, PollType.Option, [{ optiontext: "Yes", defpercalc: "1" }, { optiontext: "No" }]);
  assert.ok(option.pollId, "saved");
  assert.ok(option.editReady);
  assert.ok(option.options.every((o) => o.optionId), "options saved");
  assert.ok(option.endDatetime && option.startDatetime);
  assert.ok(admin.chat.some((m: string) => m.includes("has created a new server poll. Question: Option")));
  assert.match(lastWin(admin).data.html, /Clear poll votes<\/a> 0 players have voted/);

  // the lobby's (NEW!) with a running unvoted poll
  await refreshNewPolls(bob);
  assert.equal(newPollsOf(bob), true);

  // the playtime requirement
  bob.exp = { Living: 0 };
  handlePlayerPolling(bob);
  assert.equal(lastWin(bob).id, "polls:playerpolllist");
  assert.ok(lastWin(bob).data.html.includes(`Option ${uniq}`));
  await handleUIAction(bob, "polls:playerpolllist", "topic", { viewpoll: option.ref });
  assert.match(lastWin(bob).data.html, /type='radio' name='voteoptionref'/);
  const yes = option.options[0];
  await handleUIAction(bob, "polls:playerpoll", "topic", { src: "polls", votepollref: option.ref, voteoptionref: yes.ref });
  assert.ok(bob.chat.some((m: string) => m.includes("more hour(s) of playtime")));
  bob.exp = { Living: 600 };
  bob.chat.length = 0;
  await handleUIAction(bob, "polls:playerpoll", "topic", { src: "polls", votepollref: option.ref });
  assert.ok(bob.chat.some((m: string) => m.includes("No option was selected.")));
  await handleUIAction(bob, "polls:playerpoll", "topic", { src: "polls", votepollref: option.ref, voteoptionref: yes.ref });
  assert.ok(bob.chat.some((m: string) => m.includes("Vote successful.")), bob.chat.join("\n"));
  assert.equal(option.pollVotes, 1);
  // voted: the radios are disabled and there's no form, and revoting is refused
  await handleUIAction(bob, "polls:playerpolllist", "topic", { viewpoll: option.ref });
  assert.match(lastWin(bob).data.html, / disabled/);
  assert.doesNotMatch(lastWin(bob).data.html, /<form/);
  await handleUIAction(bob, "polls:playerpoll", "topic", { src: "polls", votepollref: option.ref, voteoptionref: yes.ref });
  assert.ok(bob.chat.some((m: string) => m.includes("Poll revoting is disabled")));

  // text reply, with revoting
  const text = await createPoll(`Text ${uniq}`, PollType.Text, [], { allowrevoting: "1", subtitle: "Tell us" });
  assert.ok(text.pollId);
  await handleUIAction(bob, "polls:playerpoll", "topic", { src: "polls", votepollref: text.ref, replytext: "" });
  assert.ok(bob.chat.some((m: string) => m.includes("blank or too long")));
  await handleUIAction(bob, "polls:playerpoll", "topic", { src: "polls", votepollref: text.ref, replytext: "more <b>cats</b>" });
  await handleUIAction(bob, "polls:playerpoll", "topic", { src: "polls", votepollref: text.ref, replytext: "more dogs" });
  assert.equal(text.pollVotes, 1, "a revote isn't counted again");
  assert.equal(await db.pollReplyOf(text.pollId, bob.userkey), "more dogs");
  await handleUIAction(bob, "polls:playerpolllist", "topic", { viewpoll: text.ref });
  assert.match(lastWin(bob).data.html, /Feedback gathering runs/);
  assert.match(lastWin(bob).data.html, /<textarea name='replytext' cols='50' rows='14'>more dogs<\/textarea>/);

  // multiple choice: only the first options_allowed are saved
  const multi = await createPoll(`Multi ${uniq}`, PollType.Multi, [{ optiontext: "A" }, { optiontext: "B" }, { optiontext: "C" }], { optionsallowed: "2" });
  assert.equal(multi.optionsAllowed, 2);
  const [a, b, c] = multi.options;
  await handleUIAction(bob, "polls:playerpoll", "topic", { src: "polls", votepollref: multi.ref, [a.ref]: String(a.optionId), [b.ref]: String(b.optionId), [c.ref]: String(c.optionId) });
  assert.ok(bob.chat.some((m: string) => m.includes("only the first 2 selected options have been saved")));
  const multiVotes = await db.pollVotesOf(multi.pollId, bob.userkey);
  assert.deepEqual(multiVotes!.map((v) => v.optionid).sort(), [a.optionId, b.optionId].sort());
  await handleUIAction(bob, "polls:playerpolllist", "topic", { viewpoll: multi.ref });
  assert.match(lastWin(bob).data.html, /You can select up to 2 options/);
  assert.match(lastWin(bob).data.html, / checked/);

  // rating: the dropdown described at the ends and the middle, the vote saved with the ratings
  const rating = await createPoll(`Rating ${uniq}`, PollType.Rating, [{ optiontext: "Food", minval: "1", maxval: "5", descmincheck: "1", descmintext: "bad", descmidcheck: "1", descmidtext: "ok", descmaxcheck: "1", descmaxtext: "great" }], { allowrevoting: "1" });
  const food = rating.options[0];
  assert.equal(food.minVal, 1);
  assert.equal(food.maxVal, 5);
  await handleUIAction(bob, "polls:playerpolllist", "topic", { viewpoll: rating.ref });
  assert.match(lastWin(bob).data.html, /<option value='1'>1 \(bad\)<\/option>/);
  assert.match(lastWin(bob).data.html, /<option value='3'>3 \(ok\)<\/option>/);
  await handleUIAction(bob, "polls:playerpoll", "topic", { src: "polls", votepollref: rating.ref, [food.ref]: "4" });
  await handleUIAction(bob, "polls:playerpoll", "topic", { src: "polls", votepollref: rating.ref, [food.ref]: "2" });
  const ratingVotes = await db.pollVotesOf(rating.pollId, bob.userkey);
  assert.equal(ratingVotes!.length, 1, "updated in place");
  assert.equal(Number(ratingVotes![0].rating), 2);
  // an option the rating poll rejects
  await holderTopic(admin, { src: "holder", optiontext: "Bad", minval: "5", maxval: "1", submitoption: "[0x0]", submitoptionpoll: rating.ref });
  assert.ok(admin.chat.some((m: string) => m.includes("Maximum value is less than minimum value.")));
  assert.equal(rating.options.length, 1);

  // instant runoff: the order voted is the order shown again
  const irv = await createPoll(`IRV ${uniq}`, PollType.Irv, [{ optiontext: "X" }, { optiontext: "Y" }, { optiontext: "Z" }]);
  const [x, y, z] = irv.options;
  await handleUIAction(bob, "polls:playerpolllist", "topic", { viewpoll: irv.ref });
  assert.match(lastWin(bob).data.html, /data-sortable='IRVdata'/);
  await handleUIAction(bob, "polls:playerpoll", "topic", { src: "polls", votepollref: irv.ref, IRVdata: [z.ref, x.ref, y.ref].join(",") });
  await handleUIAction(bob, "polls:playerpolllist", "topic", { viewpoll: irv.ref });
  const html: string = lastWin(bob).data.html;
  assert.ok(html.indexOf(z.ref) < html.indexOf(x.ref) && html.indexOf(x.ref) < html.indexOf(y.ref), "voted order");

  // everything voted on: no (NEW!)
  await refreshNewPolls(bob);
  assert.equal(newPollsOf(bob), false);

  // an edit, clearing the votes
  await holderTopic(admin, { editpoll: option.ref });
  assert.match(lastWin(admin).data.html, /Clear votes on edit/);
  await holderTopic(admin, { ...base(`Option ${uniq} edited`, PollType.Option, { radiostart: "startdatetime", startdatetimetext: option.startDatetime }), clearvotesedit: "1", submitpoll: option.ref });
  assert.equal(option.question, `Option ${uniq} edited`);
  assert.equal(option.pollVotes, 0);
  assert.ok(admin.chat.some((m: string) => m.includes("has edited a server poll")));
  assert.deepEqual(await db.pollVotesOf(option.pollId, bob.userkey), []);

  // reloading reads them back from the db with their options and counts
  await holderTopic(admin, { reloadpolls: 1 });
  const reloaded = polls.find((q) => q.pollId === multi.pollId)!;
  assert.ok(reloaded && reloaded !== multi);
  assert.equal(reloaded.options.length, 3);
  assert.equal(reloaded.pollVotes, 1);
  assert.match(lastWin(admin).data.html, new RegExp(`Multi ${uniq}`));

  // deleting an option and a poll
  const opt = reloaded.options[2];
  await holderTopic(admin, { deletepolloption: opt.ref });
  assert.equal(reloaded.options.length, 2);
  await holderTopic(admin, { deletepoll: reloaded.ref });
  assert.ok(!polls.includes(reloaded));
  await reloadPollData();
  assert.ok(!polls.some((q) => q.pollId === multi.pollId), "deleted in the db");
  for (const q of [...polls]) if (q.question?.endsWith(uniq) || q.question?.endsWith(`${uniq} edited`)) await holderTopic(admin, { deletepoll: q.ref });
});
