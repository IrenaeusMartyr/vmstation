// client/proc/investigate_show (admin_investigate.dm): the "Investigate" admin verb. Lists every investigate
// subject, the ones with a log this round first, and browses the chosen one.
import { addVerb } from "../game/verbs";
import { prompts } from "../game/input";
import { INVESTIGATE_SUBJECTS, investigateLines } from "../game/investigate";
import { R_ADMIN } from "./rights";
import { browseMessages } from "./messages";
import type { Player } from "../net/player";

const MESSAGES = "notes, memos, watchlist";
const EMPTY = " (empty)";

async function investigateShow(p: Player) {
  if (!p.mob) return;
  const present = [MESSAGES];
  const missing = ["---"];
  for (const subject of INVESTIGATE_SUBJECTS) {
    if (investigateLines(subject)) present.push(subject);
    else missing.push(`${subject}${EMPTY}`);
  }
  const combined = [...present, ...missing];
  let selected = await prompts.choose(p.mob, "Investigate", combined);
  if (!selected || !combined.includes(selected) || selected === "---") return;
  selected = selected.replace(EMPTY, "");
  if (selected === MESSAGES && p.checkRights(R_ADMIN)) {
    await browseMessages(p);
    return;
  }
  const lines = investigateLines(selected);
  if (!lines) {
    p.toChat(`<span class='danger'>No ${selected} logfile was found.</span>`);
    return;
  }
  p.openWindow({ id: `investigate${selected}`, kind: "browse", title: selected, width: 800, height: 300, data: { html: lines.join("\n") } });
}

addVerb({ name: "investigate_show", label: "Investigate", category: "Admin", rights: 0, run: (p) => investigateShow(p) });
