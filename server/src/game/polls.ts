// Player polls. vm/station change: you need 5 hours played (configurable) to vote, and you can vote
// from anywhere (ooc tab), not just the lobby
import type { Player } from "../net/player";
import { db } from "../database/db";
import { settings } from "../config";
import { escapeHtml } from "../engine/atom";
import { registerUI } from "./ui";

export async function openPolls(p: Player) {
  const polls = await db.activePolls();
  const data = await Promise.all(
    polls.map(async (q) => ({
      id: q.id,
      question: q.question,
      endsAt: new Date(q.endtime).getTime(),
      minimumMinutes: Number(q.minimum_playtime ?? settings.game.pollMinimumHours * 60),
      options: q.options ?? [],
      results: await db.pollResults(q.id),
      myVote: await db.myVote(q.id, p.ckey),
    })),
  );
  p.openWindow({ id: "polls", kind: "polls", title: "Player Polls", width: 520, height: 480, data: { polls: data, myMinutes: p.livingMinutes + p.ghostMinutes } });
}

registerUI("polls", async (p, action, params) => {
  if (action !== "vote") return;
  const pollid = Number(params.poll);
  const optionid = Number(params.option);
  const polls = await db.activePolls();
  const q = polls.find((x) => x.id === pollid);
  if (!q || !(q.options ?? []).some((o: any) => o.id === optionid)) return;
  const need = Number(q.minimum_playtime ?? settings.game.pollMinimumHours * 60);
  const have = p.livingMinutes + p.ghostMinutes;
  if (have < need && !p.isAdmin()) {
    p.toChat(`<span class='warning'>You need ${Math.ceil((need - have) / 60)} more hour(s) of playtime to vote in polls. Go play some rounds!</span>`);
    return;
  }
  await db.vote(pollid, optionid, p.ckey);
  p.toChat(`<span class='notice'>Vote for "${escapeHtml(q.question)}" recorded.</span>`);
  await openPolls(p);
});
