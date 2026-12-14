// Tongues (modules/surgery/organs/tongue.dm) and the tongueless (carbon/say.dm). The tongue gives its owner's speech its
// verb and, for many species, its accent: lizards hiss, flies buzz, zombies moan for brains, snails draaag, skeletons
// rattle in their own fonts, robotic voiceboxes speak any language, and an abductor's tongue speaks mind to mind.
import { world } from "../../../engine/world";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { Stat } from "../../../engine/mob";
import { ChatType } from "@vmstation/shared";
import { registerType } from "../../../engine/registry";
import { Carbon, Human } from "../../mobs/human";
import { Observer, followLink } from "../../mobs/observer";
import { log, LogCategory } from "../../../log";
import { Organ, getOrgan } from "../organs";
import { type SpeechArgs, SPAN_SANS, SPAN_PAPYRUS, SPAN_ROBOT } from "../../speech";
import { pick, prob, rand } from "../../util";

export class Tongue extends Organ {
  override type = "/obj/item/organ/tongue";
  override slot = "tongue";
  override zone = "mouth";
  /** say_mod: the verb its owner says things with */
  sayMod: string | null = null;
  /** Lower is more sensitive */
  tasteSensitivity = 15;
  modifiesSpeech = false;

  /** handle_speech(): change what its owner says (COMSIG_MOB_SAY) */
  handleSpeech(_speaker: Carbon, _args: SpeechArgs) {}
}

/** Forked tongues hiss their esses */
export class LizardTongue extends Tongue {
  override type = "/obj/item/organ/tongue/lizard";
  override handleSpeech(_s: Carbon, args: SpeechArgs) {
    if (args.message.startsWith("*")) return;
    args.message = args.message.replace(/s+/g, "sss").replace(/S+/g, "SSS");
  }
}

/** A fly's proboscis buzzes its zeds */
export class FlyTongue extends Tongue {
  override type = "/obj/item/organ/tongue/fly";
  override handleSpeech(_s: Carbon, args: SpeechArgs) {
    if (args.message.startsWith("*")) return;
    args.message = args.message.replace(/z+/g, "zzz").replace(/Z+/g, "ZZZ");
  }
}

/** The abductors' superlingual matrix: speech goes to everyone with a tongue attuned to the same mothership */
export class AbductorTongue extends Tongue {
  override type = "/obj/item/organ/tongue/abductor";
  mothership: string | null = null;
  /** attack_self(): attune it to the channel of the tongue in your own mouth */
  override async attackSelf(user: Mob) {
    if (!(user instanceof Human)) return;
    const T = getOrgan(user, "tongue");
    if (!(T instanceof AbductorTongue)) return;
    if (T.mothership === this.mothership) user.toChat(`<span class='notice'>${e(this.name)} is already attuned to the same channel as your own.</span>`);
    user.visibleMessage(`<span class='notice'>${e(user.name)} holds ${e(this.name)} in their hands, and concentrates for a moment.</span>`, `<span class='notice'>You attempt to modify the attunation of ${e(this.name)}.</span>`);
    if (await user.doAfter(15, this)) {
      user.toChat(`<span class='notice'>You attune ${e(this.name)} to your own channel.</span>`);
      this.mothership = T.mothership;
    }
  }
  override examine(M: Mob): string[] {
    const out = super.examine(M);
    if ((M as Mob & { hasTrait?(t: string): boolean }).hasTrait?.("abductor_training") || M instanceof Observer) {
      out.push(this.mothership ? `<span class='notice'>It is attuned to ${e(this.mothership)}.</span>` : "<span class='notice'>It is not attuned to a specific mothership.</span>");
    }
    return out;
  }
  override handleSpeech(user: Carbon, args: SpeechArgs) {
    const rendered = `<span class='abductor'><b>${e(user.realName)}:</b> ${e(args.message)}</span>`;
    log(LogCategory.Say, `${user.userkey ?? "npc"}/${user.name} (abductor): ${args.message}`);
    for (const H of world.mobs) {
      if (!(H instanceof Human) || H.stat === Stat.Dead) continue;
      const T = getOrgan(H, "tongue");
      if (T instanceof AbductorTongue && this.mothership === T.mothership) H.toChat(rendered, ChatType.Say);
    }
    for (const M of world.mobs) if (M.stat === Stat.Dead || M instanceof Observer) M.toChat(`${followLink(user)} ${rendered}`, ChatType.Say);
    args.message = "";
  }
}

/** A rotting tongue trails off and moans for brains */
export class ZombieTongue extends Tongue {
  override type = "/obj/item/organ/tongue/zombie";
  override handleSpeech(_s: Carbon, args: SpeechArgs) {
    const list = args.message.split(" ");
    const maxchanges = Math.max(Math.round(list.length / 1.5), 2);
    for (let i = rand(Math.floor(maxchanges / 2), maxchanges); i > 0; i--) {
      const insertpos = rand(1, Math.max(list.length - 1, 1)) - 1;
      const inserttext = list[insertpos] ?? "";
      if (!inserttext.endsWith("...")) list[insertpos] = `${inserttext}...`;
      if (prob(20) && list.length > 3) list.splice(insertpos, 0, `${pick(["BRAINS", "Brains", "Braaaiinnnsss", "BRAAAIIINNSSS"])}...`);
    }
    args.message = list.join(" ");
  }
}

/** Aliens hiss as they talk */
export class AlienTongue extends Tongue {
  override type = "/obj/item/organ/tongue/alien";
  override handleSpeech(speaker: Carbon) {
    speaker.playSound("hiss", 25, true, 1);
  }
}

/** Skeletons speak by rattling their teeth, in their own fonts */
export class BoneTongue extends Tongue {
  override type = "/obj/item/organ/tongue/bone";
  chattering = false;
  phomemeType = "sans";
  phomemeTypes = ["sans", "papyrus"];
  override initialize() {
    super.initialize();
    this.phomemeType = pick(this.phomemeTypes);
  }
  override handleSpeech(speaker: Carbon, args: SpeechArgs) {
    if (this.chattering) chatter(args.message, this.phomemeType, speaker);
    const span = this.phomemeType === "sans" ? SPAN_SANS : SPAN_PAPYRUS;
    if (!args.spans.includes(span)) args.spans.push(span);
  }
}

/** Robotic voiceboxes speak in the robot font */
export class RobotTongue extends Tongue {
  override type = "/obj/item/organ/tongue/robot";
  override handleSpeech(_s: Carbon, args: SpeechArgs) {
    if (!args.spans.includes(SPAN_ROBOT)) args.spans.push(SPAN_ROBOT);
  }
}

/** Snails draaag eeeveeery leeetteeer */
export class SnailTongue extends Tongue {
  override type = "/obj/item/organ/tongue/snail";
  override handleSpeech(_s: Carbon, args: SpeechArgs) {
    let out = "";
    for (const ch of args.message) out += /[A-Za-z]/.test(ch) ? ch + ch + ch : ch;
    args.message = out;
  }
}

/** chatter(): a skeleton's speech as a rattle of sounds, one per word, pausing at punctuation */
export async function chatter(message: string, phomeme: string, A: Atom) {
  const items: (number | string)[] = [];
  for (const m of message.matchAll(/([a-z\d]*)([^a-z\d\s])?/gi)) {
    if (m[1]) items.push(m[1].length);
    if (m[2]) items.push(m[2]);
  }
  const mult = { papyrus: 0.5, griffin: 0.5, sans: 0.7, owl: 0.7 }[phomeme] ?? 1;
  const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));
  for (const item of items) {
    if (typeof item === "string") {
      if (item === "," || item === ":") await sleep(3);
      if (item === "!" || item === "?" || item === ".") await sleep(6);
      continue;
    }
    const length = Math.min(item, 10);
    if (length === 0) await sleep(1);
    A.playSound(`sound/chatter/${phomeme}_${length}.ogg`, 40, false, 3);
    await sleep((length + 1) * mult);
  }
}

/** handle_tongueless_speech(): without a tongue, the hard consonants turn to vowels and gaps */
function handleTonguelessSpeech(args: SpeechArgs) {
  let message = args.message;
  if (message.startsWith("*")) return;
  message = message.replace(/[gdntke]+/g, pick(["aa", "oo", "'"]));
  message = message.replace(/[GDNTKE]+/g, pick(["AA", "OO", "'"]));
  args.message = message;
}

// COMSIG_MOB_SAY: the tongue in a carbon's mouth (or the lack of one) changes what it says
world.events.on("mobSay", (m: Mob, args: SpeechArgs) => {
  if (!(m instanceof Carbon)) return;
  const T = getOrgan(m, "tongue");
  if (!T) return handleTonguelessSpeech(args);
  if (T instanceof Tongue && T.modifiesSpeech) T.handleSpeech(m, args);
});

/** The tongue's say_mod replaces the species' while it's in (Insert/Remove set species.say_mod) */
export function tongueSayMod(C: Carbon): string | null {
  const T = getOrgan(C, "tongue");
  return T instanceof Tongue ? T.sayMod : null;
}

registerType("/obj/item/organ/tongue", Tongue);
registerType("/obj/item/organ/tongue/lizard", LizardTongue);
registerType("/obj/item/organ/tongue/fly", FlyTongue);
registerType("/obj/item/organ/tongue/abductor", AbductorTongue);
registerType("/obj/item/organ/tongue/zombie", ZombieTongue);
registerType("/obj/item/organ/tongue/alien", AlienTongue);
registerType("/obj/item/organ/tongue/bone", BoneTongue);
registerType("/obj/item/organ/tongue/robot", RobotTongue);
registerType("/obj/item/organ/tongue/snail", SnailTongue);
