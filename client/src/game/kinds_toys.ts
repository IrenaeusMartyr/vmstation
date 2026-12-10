// The haunted magic eightball's voting window (the original's eightball tgui interface): while it's being shaken,
// the question and every answer with its votes; a ghost's own vote is highlighted.
import { h } from "../ui/dom";
import { registerWindow } from "./windows";

interface EightballAnswer {
  answer: string;
  amount: number;
  selected: boolean;
}

registerWindow("eightball", (c) => {
  const d = c.data as { shaking: boolean; question: string | null; answers: EightballAnswer[] };
  if (!d.shaking) {
    c.body.append(h("div", { class: "notice" }, "The eightball is not currently being shaken."));
    return;
  }
  const buttons = d.answers.map((a) => h("button", { class: a.selected ? "selected" : "", onclick: () => c.act("vote", { answer: a.answer }) }, `${a.answer} (${a.amount})`));
  c.body.append(h("div", { class: "section" }, h("h3", null, d.question ?? ""), h("div", null, ...buttons)));
});
