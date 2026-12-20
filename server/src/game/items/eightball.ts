// The magic eightball (game/objects/items/eightball.dm): ask aloud, shake, and it rattles an answer. One in a hundred
// is haunted (the dead vote on the answer); the broken one only ever gives the same answer.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { sendSpeech } from "../speech";
import { notifyGhosts } from "../mobs/observer";
import { openUI, registerUI, UIState, type UIHost } from "../ui";
import { pick, prob } from "../util";

const POSSIBLE_ANSWERS = [
  "It is certain",
  "It is decidedly so",
  "Without a doubt",
  "Yes definitely",
  "You may rely on it",
  "As I see it, yes",
  "Most likely",
  "Outlook good",
  "Yes",
  "Signs point to yes",
  "Reply hazy try again",
  "Ask again later",
  "Better not tell you now",
  "Cannot predict now",
  "Concentrate and ask again",
  "Don't count on it",
  "My reply is no",
  "My sources say no",
  "Outlook not so good",
  "Very doubtful",
] as const;

/** /obj/item/toy/eightball */
export class Eightball extends Item {
  override type = "/obj/item/toy/eightball";
  override verbSay = "rattles";
  shaking = false;
  onCooldown = false;
  shakeTime = 5000;
  cooldownTime = 10000;

  override initialize() {
    super.initialize();
    // INITIALIZE_HINT_QDEL
    if (this.makeHaunted()) this.qdel();
  }

  /** MakeHaunted(): one in a hundred is replaced by a haunted one */
  protected makeHaunted(): boolean {
    const haunted = prob(1);
    if (haunted) world.spawn("/obj/item/toy/eightball/haunted", this.loc);
    return haunted;
  }

  override async attackSelf(user: Mob) {
    if (this.shaking) return;
    if (this.onCooldown) {
      user.toChat(`<span class='warning'>${e(this.name)} was shaken recently, it needs time to settle.</span>`);
      return;
    }
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts shaking ${e(this.name)}.</span>`, `<span class='notice'>You start shaking ${e(this.name)}.</span>`, "<span class='italics'>You hear shaking and sloshing.</span>");
    this.shaking = true;
    this.startShaking(user);
    if (await user.doAfter(this.shakeTime, user, { needHands: true })) {
      const answer = this.getAnswer();
      sendSpeech(this, answer, 7, [], this.defaultLanguage(), null);
      this.onCooldown = true;
      this.addTimer(() => this.clearCooldown(), this.cooldownTime);
    }
    this.shaking = false;
  }

  protected startShaking(_user: Mob) {}

  protected getAnswer(): string {
    return pick(POSSIBLE_ANSWERS);
  }

  private clearCooldown() {
    this.onCooldown = false;
  }
}

/** /obj/item/toy/eightball/broken: it only ever gives the one answer */
export class BrokenEightball extends Eightball {
  override type = "/obj/item/toy/eightball/broken";
  fixedAnswer = "";
  override initialize() {
    super.initialize();
    this.fixedAnswer = pick(POSSIBLE_ANSWERS);
  }
  protected override getAnswer() {
    return this.fixedAnswer;
  }
}

const hauntedBalls = new Set<HauntedEightball>();

/** /obj/item/toy/eightball/haunted: it asks the dead, who vote on the answer while it's shaken */
export class HauntedEightball extends Eightball implements UIHost {
  override type = "/obj/item/toy/eightball/haunted";
  override shakeTime = 15000;
  override cooldownTime = 180000;
  lastMessage: string | null = null;
  selectedMessage: string | null = null;
  /** userkey to the answer that ghost picked. Never cleared */
  votes = new Map<string, string>();
  uiKind = "eightball";
  uiSize: [number, number] = [400, 600];
  uiState = UIState.Observer;

  override initialize() {
    super.initialize();
    hauntedBalls.add(this);
  }
  override destroy() {
    hauntedBalls.delete(this);
    super.destroy();
  }

  protected override makeHaunted() {
    return false;
  }

  override attackGhost(user: Mob) {
    if (!this.shaking) {
      user.toChat(`<span class='warning'>${e(this.name)} is not currently being shaken.</span>`);
      return false;
    }
    openUI(user, this);
    return super.attackGhost(user);
  }

  /** Hear(): it remembers the last thing said near it */
  hear(rawMessage: string) {
    this.lastMessage = rawMessage;
  }

  protected override startShaking(user: Mob) {
    this.selectedMessage = this.lastMessage;
    const link = `<a href='#' data-action='ui' data-ui='eightball' data-act='interact' data-ball='${this.id}'>(Click to help)</a>`;
    notifyGhosts(`${e(user.name)} is shaking ${e(this.name)}, hoping to get an answer to "${e(this.selectedMessage ?? "")}"`, { source: this, enterLink: link, action: "attack" });
  }

  private getVoteTallies(): Map<string, number> {
    const answers = new Map<string, number>();
    for (const selected of this.votes.values()) answers.set(selected, (answers.get(selected) ?? 0) + 1);
    return answers;
  }

  /** get_answer(): most_amount is never raised, so the last answer to get any vote wins */
  protected override getAnswer() {
    if (!this.votes.size) return pick(POSSIBLE_ANSWERS);
    const mostAmount = 0;
    let mostPopularAnswer = "";
    for (const [A, amount] of this.getVoteTallies()) if (amount > mostAmount) mostPopularAnswer = A;
    return mostPopularAnswer;
  }

  uiTitle() {
    return this.name;
  }

  uiData(user: Mob) {
    const tallied = this.getVoteTallies();
    return {
      shaking: this.shaking,
      question: this.selectedMessage,
      answers: POSSIBLE_ANSWERS.map((pa) => ({ answer: pa, amount: tallied.get(pa) ?? 0, selected: this.votes.get(user.userkey ?? "") === pa })),
    };
  }

  /** ui_act(): `!selected_answer in possible_answers` is never true, so any answer counts */
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "vote") return;
    this.votes.set(user.userkey ?? "", String(params.answer));
    return true;
  }
}

// HEAR_1
world.events.on("hear", (_speaker: Atom, message: string, _language: string, _kind: string, range: number, source: Atom) => {
  for (const ball of hauntedBalls) if (world.inView(source, ball, range)) ball.hear(message);
});

// Topic(): the notification's link, for observers only
registerUI("eightball", (p, action, params) => {
  if (action !== "interact" || !p.mob?.isType("/mob/dead/observer")) return;
  const ball = world.atoms.get(Number(params.ball));
  if (ball instanceof HauntedEightball) openUI(p.mob, ball);
});

registerType("/obj/item/toy/eightball", Eightball);
registerType("/obj/item/toy/eightball/broken", BrokenEightball);
registerType("/obj/item/toy/eightball/haunted", HauntedEightball);
