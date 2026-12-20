// Vocal cords (modules/surgery/organs/vocal_cords.dm): organs spoken through with the :x key. Adamantine golems'
// cords resonate a message to every golem with a resonator; the colossus's divine cords carry the Voice of God, a
// command that everyone who hears it obeys, more strongly the fewer it names and the holier (or louder) the speaker.
import { world } from "../../../engine/world";
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { Stat, Intent } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { Carbon, Human } from "../../mobs/human";
import { Living } from "../../mobs/living";
import { Observer, followLink } from "../../mobs/observer";
import { Organ, getOrgan } from "../organs";
import { livingSay } from "../../speech";
import { prompts } from "../../input";
import { messageAdminsHtml } from "../../announce";
import { isCultist } from "../../antag/cult";
import { isServant } from "../../antag/clockcult";
import { antiMagicCheck } from "../../combat/anti_magic";
import { devilOf } from "../../antag/devil";
import { brainDamageLine } from "../traumas";
import { halDelusion } from "../../hallucination";
import { slip } from "../../slippery";
import { log, LogCategory } from "../../../log";
import { pick, prob, displayTimeText } from "../../util";
import { SSblackbox, FeedbackType } from "../../blackbox";
import type { Movable } from "../../../engine/movable";

const COOLDOWN_STUN = 120000;
const COOLDOWN_DAMAGE = 60000;
const COOLDOWN_MEME = 30000;
const COOLDOWN_NONE = 10000;
/** GLOB.command_positions */
const COMMAND_POSITIONS = ["Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer"];

/** Organs used through speech on the :x channel */
export class VocalCords extends Organ {
  override type = "/obj/item/organ/vocal_cords";
  override slot = "vocal_cords";
  override zone = "mouth";
  override decayFactor = 0;
  override healingFactor = 0;
  spans: string[] | null = null;
  /** can_speak_with(): any limits on speaking with them */
  canSpeakWith(): boolean {
    return true;
  }
  /** speak_with(): what the organ does */
  speakWith(_message: string) {}
  /** handle_speech(): actually say the message */
  handleSpeech(message: string) {
    if (this.owner) livingSay(this.owner, message, { spans: this.spans ?? [] });
  }
}

/** The adamantine resonator: how golems "hear" their leaders */
export class AdamantineResonator extends Organ {
  override type = "/obj/item/organ/adamantine_resonator";
  override slot = "adamantine_resonator";
  override zone = "head";
}

/** Adamantine vocal cords: resonate a message to every nearby golem */
export class AdamantineVocalCords extends VocalCords {
  override type = "/obj/item/organ/vocal_cords/adamantine";
  get actionId() {
    return `resonate_${this.id}`;
  }
  override onInsert(M: Carbon) {
    M.addAction({ id: this.actionId, name: "Resonate", icon: "icons/mob/actions/actions_spells", state: "voice_of_god", use: () => void this.trigger() });
  }
  override onRemove(M: Carbon) {
    M.removeAction(this.actionId);
  }
  async trigger() {
    const owner = this.owner;
    if (!owner) return;
    const message = await prompts.text(owner, "Resonate", "Resonate a message to all nearby golems.", 200);
    if (this.destroyed || owner.destroyed || !message) return;
    livingSay(owner, `.x${message}`);
  }
  override handleSpeech(message: string) {
    const owner = this.owner;
    if (!owner) return;
    const msg = `<span class='resonate'><span class='name'>${e(owner.realName)}</span> <span class='message'>resonates, "${e(message)}"</span></span>`;
    for (const p of world.players) {
      const m = p.mob;
      if (m instanceof Carbon && getOrgan(m, "adamantine_resonator")) m.toChat(msg);
      if (m instanceof Observer) m.toChat(`${followLink(owner)} ${msg}`);
    }
  }
}

/** The colossus's divine vocal cords: the Voice of God */
export class ColossusVocalCords extends VocalCords {
  override type = "/obj/item/organ/vocal_cords/colossus";
  nextCommand = 0;
  cooldownMod = 1;
  baseMultiplier = 1;
  override spans: string[] | null = ["colossus", "yell"];
  get actionId() {
    return `voice_of_god_${this.id}`;
  }
  override onInsert(M: Carbon) {
    M.addAction({ id: this.actionId, name: "Voice of God", icon: "icons/mob/actions/actions_items", state: "voice_of_god", use: () => void this.trigger() });
  }
  override onRemove(M: Carbon) {
    M.removeAction(this.actionId);
  }
  isAvailable() {
    const owner = this.owner;
    return world.time >= this.nextCommand && !!owner && owner.canSpeak() && !owner.stat;
  }
  async trigger() {
    const owner = this.owner;
    if (!owner) return;
    if (!this.isAvailable()) {
      if (world.time < this.nextCommand) owner.toChat(`<span class='notice'>You must wait ${displayTimeText(this.nextCommand - world.time)} before Speaking again.</span>`);
      return;
    }
    const command = await prompts.text(owner, "Command", "Speak with the Voice of God", 512);
    if (this.destroyed || owner.destroyed || !command) return;
    livingSay(owner, `.x${command}`);
  }
  override canSpeakWith() {
    const owner = this.owner;
    if (!owner) return false;
    if (world.time < this.nextCommand) {
      owner.toChat(`<span class='notice'>You must wait ${displayTimeText(this.nextCommand - world.time)} before Speaking again.</span>`);
      return false;
    }
    if (!owner.canSpeak()) {
      owner.toChat("<span class='warning'>You are unable to speak!</span>");
      return false;
    }
    return true;
  }
  /** The voice of god speaks for it */
  override handleSpeech() {
    this.owner?.playSound("sound/magic/clockwork/invoke_general.ogg", 300, true, 5);
  }
  override speakWith(message: string) {
    if (!this.owner) return;
    const cooldown = voiceOfGod(message.toUpperCase(), this.owner, this.spans, this.baseMultiplier);
    this.nextCommand = world.time + cooldown * this.cooldownMod;
  }
}

/** get_full_job_name(): the abbreviations people use, spelled out */
function getFullJobName(job: string): string {
  return job.toLowerCase()
    .replace(/cap(?!tain)/g, "captain").replace(/cmo/g, "chief medical officer").replace(/hos/g, "head of security")
    .replace(/hop/g, "head of personnel").replace(/rd/g, "research director").replace(/ce/g, "chief engineer")
    .replace(/qm/g, "quartermaster").replace(/(?<!security )officer/g, "security officer").replace(/(?<!station )engineer/g, "station engineer")
    .replace(/atmos tech/g, "atmospheric technician").replace(/(?<!medical )doctor|medic(?!al)/g, "medical doctor")
    .replace(/(?<!shaft )miner/g, "shaft miner").replace(/chef/g, "cook").replace(/(?<!cy)borg/g, "cyborg");
}

const W = (s: string) => new RegExp(s);
const STUN = W("stop|wait|stand still|hold on|halt"), KNOCKDOWN = W("drop|fall|trip|knockdown"), SLEEP = W("sleep|slumber|rest");
const VOMIT = W("vomit|throw up|sick"), SILENCE = W("shut up|silence|be silent|ssh|quiet|hush"), HALLUCINATE = W("see the truth|hallucinate");
const WAKEUP = W("wake up|awaken"), HEAL = W("live|heal|survive|mend|life|heroes never die"), HURT = W("die|suffer|hurt|pain|death");
const BLEED = W("bleed|there will be blood"), BURN = W("burn|ignite"), HOT = W("heat|hot|hell"), COLD = W("cold|cool down|chill|freeze");
const REPULSE = W("shoo|go away|leave me alone|begone|flee|fus ro dah|get away|repulse"), ATTRACT = W("come here|come to me|get over here|attract");
const WHOAREYOU = W("who are you|say your name|state your name|identify"), SAYMYNAME = W("say my name|who am i|whoami"), KNOCKKNOCK = W("knock knock");
const STATELAWS = W("state laws|state your laws"), MOVE = W("move|walk"), LEFT = W("left|west|port"), RIGHT = W("right|east|starboard");
const UP = W("up|north|fore"), DOWN = W("down|south|aft"), WALK = W("slow down"), RUN = W("run"), HELPINTENT = W("help|hug");
const DISARMINTENT = W("disarm"), GRABINTENT = W("grab"), HARMINTENT = W("harm|fight|punch"), THROWMODE = W("throw|catch");
const FLIP = W("flip|rotate|revolve|roll|somersault"), SPEAK = W("speak|say something"), GETUP = W("get up"), SIT = W("sit"), STAND = W("stand");
const DANCE = W("dance"), JUMP = W("jump"), SALUTE = W("salute"), DEATHGASP = W("play dead"), CLAP = W("clap|applaud"), HONK = W("ho+nk");
const MULTISPIN = W("like a record baby|right round");

/** The step towards or away from another atom */
function dirTowards(from: Mob, to: Mob) {
  let d = 0;
  if (to.y > from.y) d |= 1;
  else if (to.y < from.y) d |= 2;
  if (to.x > from.x) d |= 4;
  else if (to.x < from.x) d |= 8;
  return d;
}

/**
 * voice_of_god(): say the message, then every living listener in view who can hear it (and isn't shielded from
 * magic or wearing earmuffs) obeys the first command found in it. Returns the cooldown it costs
 */
export function voiceOfGod(message: string, user: Living, spanList: string[] | null, baseMultiplier = 1, includeSpeaker = false, adminMessage = true): number {
  let cooldown = 0;
  if (!user || !user.canSpeak() || user.stat) return 0;
  const logMessage = message.toUpperCase();
  if (!spanList || !spanList.length) spanList = isCultist(user) ? ["narsiesmall"] : isServant(user) ? ["ratvar"] : [];
  livingSay(user, message, { spans: spanList });
  message = message.toLowerCase();
  let listeners: Living[] = [];
  for (const L of world.mobsInView(user, 8)) {
    if (!(L instanceof Living) || !L.canHear() || antiMagicCheck(L, false, true) || L.stat === Stat.Dead) continue;
    if (L === user && !includeSpeaker) continue;
    if (L instanceof Human && L.slots.ears?.isType("/obj/item/clothing/ears/earmuffs")) continue;
    listeners.push(L);
  }
  if (!listeners.length) return COOLDOWN_NONE;
  let power = baseMultiplier;
  const role = user.mind?.assignedRole ?? null;
  // Chaplains are very good at speaking with the voice of god; command staff has authority; mimes, why are you speaking
  if (role === "Chaplain") power *= 2;
  if (role && COMMAND_POSITIONS.includes(role)) power *= 1.4;
  if (role === "Mime") power *= 0.5;
  // Cultists and servants are closer to their gods, and more powerful, but they give themselves away
  if (isCultist(user) || isServant(user)) power *= 2;
  // A name or a job at the start focuses the command
  const specific: Living[] = [];
  let found: string | null = null;
  message = getFullJobName(message);
  for (const L of listeners) {
    const devil = devilOf(L);
    const real = L.realName.toLowerCase();
    const first = real.split(" ")[0];
    const job = ((L as Living & { job?: string | null }).job ?? "").toLowerCase();
    if (devil && message.includes(devil.truename.toLowerCase())) {
      // Devil names are unique, and a devil addressed by god himself is in trouble
      const start = message.indexOf(devil.truename.toLowerCase());
      listeners = [L];
      power *= 5;
      message = message.slice(0, start) + message.slice(start + devil.truename.length);
      break;
    } else if (message.startsWith(real)) {
      specific.push(L);
      found = real;
    } else if (first && message.startsWith(first)) {
      specific.push(L);
      found = first;
    } else if (job && message.startsWith(job)) {
      specific.push(L);
      found = job;
    }
  }
  if (specific.length) {
    listeners = specific;
    // Twice as strong on one person, half again on two, and so on
    power *= 1 + 1 / specific.length;
    message = message.slice(found?.length ?? 0);
  }
  let i = 0;
  const later = (m: Living, ms: number, fn: () => void) => m.addTimer(fn, ms);
  const carbons = listeners.filter((L): L is Carbon => L instanceof Carbon);
  const humans = listeners.filter((L): L is Human => L instanceof Human);
  const intent = (I: Intent) => {
    cooldown = COOLDOWN_MEME;
    for (const H of humans) {
      later(H, i * 200, () => {
        H.intent = I;
        H.updateHud();
        const target = pick(world.mobsInView(H, 1).filter((m) => m !== H) as Mob[]);
        if (target) (H as Human & { clickOn?(t: Mob): void }).clickOn?.(target);
      });
      i++;
    }
  };
  if (STUN.test(message)) {
    cooldown = COOLDOWN_STUN;
    for (const L of listeners) L.stun(6000 * power);
  } else if (KNOCKDOWN.test(message)) {
    cooldown = COOLDOWN_STUN;
    for (const L of listeners) L.paralyze(6000 * power);
  } else if (SLEEP.test(message)) {
    cooldown = COOLDOWN_STUN;
    for (const C of carbons) C.sleeping(4000 * power);
  } else if (VOMIT.test(message)) {
    cooldown = COOLDOWN_STUN;
    for (const C of carbons) (C as Carbon & { vomit?(n: number): void }).vomit?.(10 * power);
  } else if (SILENCE.test(message)) {
    cooldown = COOLDOWN_STUN;
    for (const C of carbons) {
      if (role === "Curator" || role === "Mime") power *= 3;
      C.silent += 10 * power;
    }
  } else if (HALLUCINATE.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const C of carbons) void halDelusion(C, undefined, 15000 * power, false);
  } else if (WAKEUP.test(message)) {
    cooldown = COOLDOWN_DAMAGE;
    for (const L of listeners) L.sleepingUntil = 0;
  } else if (HEAL.test(message)) {
    cooldown = COOLDOWN_DAMAGE;
    for (const L of listeners) {
      L.adjustBruteLoss(-10 * power);
      L.adjustFireLoss(-10 * power);
    }
  } else if (HURT.test(message)) {
    cooldown = COOLDOWN_DAMAGE;
    for (const L of listeners) L.applyDamage(15 * power, "brute", "chest");
  } else if (BLEED.test(message)) {
    cooldown = COOLDOWN_DAMAGE;
    for (const H of humans) H.bleedRate += 5 * power;
  } else if (BURN.test(message)) {
    cooldown = COOLDOWN_DAMAGE;
    for (const L of listeners) {
      L.adjustFireStacks(1 * power);
      L.igniteMob();
    }
  } else if (HOT.test(message)) {
    cooldown = COOLDOWN_DAMAGE;
    for (const L of listeners) L.bodytemperature += 50 * power;
  } else if (COLD.test(message)) {
    cooldown = COOLDOWN_DAMAGE;
    for (const L of listeners) L.bodytemperature -= 50 * power;
  } else if (REPULSE.test(message)) {
    cooldown = COOLDOWN_DAMAGE;
    for (const L of listeners) {
      const d = dirTowards(user, L);
      let t = L.getTurf();
      for (let n = 0; n < 3 * power && t; n++) t = t.getStep(d) ?? t;
      if (t) L.throwAt(t, 3 * power, 1 * power, user);
    }
  } else if (ATTRACT.test(message)) {
    cooldown = COOLDOWN_DAMAGE;
    for (const L of listeners) {
      const t = user.getTurf()?.getStep(dirTowards(user, L));
      if (t) L.throwAt(t, 3 * power, 1 * power, user);
    }
  } else if (WHOAREYOU.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) {
      const text = devilOf(L)?.truename ?? L.realName;
      later(L, 500 * i, () => L.say(text));
      i++;
    }
  } else if (SAYMYNAME.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) {
      later(L, 500 * i, () => L.say(user.name));
      i++;
    }
  } else if (KNOCKKNOCK.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) {
      later(L, 500 * i, () => L.say("Who's there?"));
      i++;
    }
  } else if (STATELAWS.test(message)) {
    cooldown = COOLDOWN_STUN;
    for (const S of listeners) void (S as Living & { statelaws?(force: boolean): Promise<void> }).statelaws?.(true);
  } else if (MOVE.test(message)) {
    cooldown = COOLDOWN_MEME;
    const direction = UP.test(message) ? 1 : DOWN.test(message) ? 2 : LEFT.test(message) ? 8 : RIGHT.test(message) ? 4 : 0;
    for (let iter = 1; iter <= 5 * power; iter++) for (const L of listeners) later(L, 1000 * (iter - 1), () => L.step(direction || pick([1, 2, 4, 8])));
  } else if (WALK.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) L.moveIntent = "walk";
  } else if (RUN.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) L.moveIntent = "run";
  } else if (HELPINTENT.test(message)) intent(Intent.Help);
  else if (DISARMINTENT.test(message)) intent(Intent.Disarm);
  else if (GRABINTENT.test(message)) intent(Intent.Grab);
  else if (HARMINTENT.test(message)) intent(Intent.Harm);
  else if (THROWMODE.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const C of carbons) {
      C.throwMode = true;
      C.updateHud();
    }
  } else if (FLIP.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) L.emote("flip");
  } else if (SPEAK.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) {
      later(L, 500 * i, () => L.say(brainDamageLine()));
      i++;
    }
  } else if (GETUP.test(message)) {
    // Stun removal
    cooldown = COOLDOWN_DAMAGE;
    for (const L of listeners) {
      L.setResting(false, true);
      L.stunnedUntil = L.knockdownUntil = L.paralyzedUntil = L.unconsciousUntil = 0;
      L.updateStat();
      L.updateMobility();
    }
  } else if (SIT.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) {
      const chair = L.getTurf()?.contents.find((c) => c.isType("/obj/structure/chair"));
      (chair as Movable | undefined)?.buckleMob(L);
    }
  } else if (STAND.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) {
      if (L.buckledTo?.isType("/obj/structure/chair")) L.buckledTo.unbuckleMob(L);
    }
  } else if (DANCE.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) {
      later(L, 500 * i, () => L.emote("dance"));
      i++;
    }
  } else if (JUMP.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) {
      if (prob(25)) later(L, 500 * i, () => L.say("HOW HIGH?!!"));
      later(L, 500 * i, () => L.emote("jump"));
      i++;
    }
  } else if (SALUTE.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) {
      later(L, 500 * i, () => L.emote("salute"));
      i++;
    }
  } else if (DEATHGASP.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) {
      later(L, 500 * i, () => L.emote("deathgasp"));
      i++;
    }
  } else if (CLAP.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) {
      later(L, 500 * i, () => L.emote("clap"));
      i++;
    }
  } else if (HONK.test(message)) {
    cooldown = COOLDOWN_MEME;
    user.addTimer(() => user.playSound("sound/items/bikehorn.ogg", 300, true), 2500);
    if (role === "Clown") for (const C of carbons) slip(C, 14000 * power, null);
  } else if (MULTISPIN.test(message)) {
    cooldown = COOLDOWN_MEME;
    for (const L of listeners) world.fx({ kind: "flick", id: L.id, state: "flip", duration: 2500 }, L);
  } else cooldown = COOLDOWN_NONE;
  const names = listeners.map((L) => L.name).join(", ");
  if (adminMessage) messageAdminsHtml(`${e(user.userkey ?? user.name)} has said '${e(logMessage)}' with a Voice of God, affecting ${e(names)}, with a power multiplier of ${power}.`);
  log(LogCategory.Game, `${user.userkey ?? "npc"}/${user.name} has said '${logMessage}' with a Voice of God, affecting ${names}, with a power multiplier of ${power}.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "voice_of_god", 1, logMessage);
  return cooldown;
}

// saymode/vocalcords: a carbon with vocal cords speaks through them
world.events.on("vocalCordsSay", (m: Mob, message: string) => {
  if (!(m instanceof Carbon)) return;
  const V = getOrgan(m, "vocal_cords");
  if (V instanceof VocalCords && V.canSpeakWith()) {
    V.handleSpeech(message);
    V.speakWith(message);
  }
});

registerType("/obj/item/organ/vocal_cords", VocalCords);
registerType("/obj/item/organ/adamantine_resonator", AdamantineResonator);
registerType("/obj/item/organ/vocal_cords/adamantine", AdamantineVocalCords);
registerType("/obj/item/organ/vocal_cords/colossus", ColossusVocalCords);
