// Little office gadgets: the hand labeler and the tape recorder. Ported from paperwork/handlabeler.dm and
// devices/taperecorder.dm. The detective's best friends (after the flask)
import { world } from "../../engine/world";
import { paperFromHtml } from "./paperwork";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import { IdCard } from "./items";
import { registerType } from "../../engine/registry";
import { registerUI } from "../ui";
import { htmlDecode, pick, pThem, pTheyre } from "../util";
import type { Movable } from "../../engine/movable";
import { distance } from "../../engine/movable";
import { composeMessage, MODE_WHISPER, MODE_WHISPER_CRIT, sendSpeech, stars } from "../speech";
import { Cyborg } from "../mobs/silicon";
import { sleep } from "../../engine/datum";

// ---- hand labeler ----
export class HandLabeler extends Item {
  override type = "/obj/item/hand_labeler";
  label: string | null = null;
  labelsLeft = 30;
  mode = false;
  /** suicide_act(): labelled a suicide, ID card and mind too */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} is pointing ${escapeHtml(this.name)} at ${pThem(user)}self. ${pTheyre(user, true)} going to label ${pThem(user)}self as a suicide!</span>`);
    this.labelsLeft = Math.max(this.labelsLeft - 1, 0);
    const oldRealName = user.realName;
    user.realName += " (suicide)";
    // No conflicts with their identification card: only theirs is renamed, not everyone's they carry
    for (const A of user.getAllContents()) {
      if (!(A instanceof IdCard) || A.registeredName !== oldRealName) continue;
      A.registeredName = user.realName;
      A.updateLabel();
    }
    // Not even death will take away the stain
    if (user.mind) user.mind.name += " (suicide)";
    this.mode = true;
    this.iconState = "labeler1";
    this.label = "suicide";
    return SuicideDamage.Oxy;
  }
  override attackSelf(user: Mob) {
    this.mode = !this.mode;
    this.iconState = `labeler${this.mode ? 1 : 0}`;
    if (!this.mode) return user.toChat(`<span class='notice'>You turn off ${escapeHtml(this.name)}.</span>`);
    user.toChat(`<span class='notice'>You turn on ${escapeHtml(this.name)}.</span>`);
    user.client?.openWindow({ id: `label${this.id}`, kind: "textinput", title: "Set label", width: 300, height: 160, data: { ui: "labeler", action: "set", arg: "text", extra: { l: this.id }, prompt: "Label text?", maxLength: 42 } });
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !this.mode) return;
    if (!this.labelsLeft) return user.toChat("<span class='warning'>No labels left!</span>");
    if (!this.label) return user.toChat("<span class='warning'>No text set!</span>");
    if (target.name.length + this.label.length > 64) return user.toChat("<span class='warning'>Label too big!</span>");
    if ((target as Atom & { isMob?: () => boolean }).isMob?.()) return user.toChat("<span class='warning'>You can't label creatures!</span>");
    if (target.isTurf()) return;
    user.visibleMessage(`${escapeHtml(user.name)} labels ${escapeHtml(target.name)} as ${escapeHtml(this.label)}.`, `<span class='notice'>You label ${escapeHtml(target.name)} as ${escapeHtml(this.label)}.</span>`, undefined, user);
    target.name = `${target.name} (${this.label})`;
    this.labelsLeft--;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/hand_labeler_refill")) {
      user.toChat(`<span class='notice'>You insert ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`);
      item.qdel();
      this.labelsLeft = 30;
      return true;
    }
    return super.attackBy(item, user);
  }
}
/** /obj/item/hand_labeler/borg: never runs out, and the labels come out of the cyborg's cell */
export class CyborgHandLabeler extends HandLabeler {
  override type = "/obj/item/hand_labeler/borg";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    const startingLabels = this.labelsLeft;
    super.afterAttack(target, user, proximity);
    if (!(user instanceof Cyborg)) return;
    // 50 per label. Magical cyborg paper doesn't come cheap
    const used = startingLabels - this.labelsLeft;
    this.labelsLeft = startingLabels;
    if (used) user.cell?.use(used * 50);
  }
}
registerUI("labeler", (p, _a, params) => {
  const l = world.get(Number(params.l));
  if (!(l instanceof HandLabeler) || !p.mob || l.loc !== p.mob) return;
  const str = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 42);
  if (!str) return p.mob.toChat("<span class='warning'>Invalid text!</span>");
  l.label = str;
  p.mob.toChat(`<span class='notice'>You set the text to '${escapeHtml(str)}'.</span>`);
});

// ---- tapes + recorder ----
/** /obj/item/tape: ten minutes of whatever the recorder heard */
export class Tape extends Item {
  override type = "/obj/item/tape";
  maxCapacity = 600;
  usedCapacity = 0;
  storedinfo: string[] = [];
  /** used_capacity when each line went down */
  timestamp: number[] = [];
  ruined = false;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/tape/random")) this.iconState = `tape_${pick(["white", "blue", "red", "yellow", "purple"])}`;
  }
  /** fire_act(): fires destroy the tape */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    this.ruin();
    return super.fireAct(exposedTemperature, exposedVolume);
  }
  override attackSelf(user: Mob) {
    if (this.ruined) return;
    user.toChat("<span class='notice'>You pull out all the tape!</span>");
    this.ruin();
  }
  /** ruin(): only one overlay however often it's called */
  ruin() {
    if (!this.ruined) this.addOverlay(RIBBON);
    this.ruined = true;
  }
  fix() {
    this.cutOverlay(RIBBON);
    this.ruined = false;
  }
  /** attackby(): `ruined && screwdriver || pen`, so a pen winds even a good tape back in */
  override async attackBy(I: Item, user: Mob) {
    if ((this.ruined && I.isTool("screwdriver")) || I.isType("/obj/item/pen")) {
      user.toChat("<span class='notice'>You start winding the tape back in...</span>");
      if (await I.useTool(this, user, 120)) {
        user.toChat("<span class='notice'>You wound the tape back in.</span>");
        this.fix();
      }
      return true;
    }
    return false;
  }
}
const RIBBON = { icon: "icons/obj/device", state: "ribbonoverlay" };

/** time2text(used_capacity * 10, "mm:ss") */
const mmss = (s: number) => `${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** Recorders that are recording, so we don't scan the world on every word */
const recordingNow = new Set<TapeRecorder>();

/** /obj/item/taperecorder: records everything it hears to its tape, a second of tape a second, and plays it back */
export class TapeRecorder extends Item {
  override type = "/obj/item/taperecorder";
  recording = false;
  playing = false;
  playsleepseconds = 0;
  tape: Tape | null = null;
  startingTapeType: string | null = "/obj/item/tape/random";
  openPanel = false;
  canprint = true;

  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/taperecorder/empty")) this.startingTapeType = null;
    if (this.startingTapeType) this.tape = world.spawn<Tape>(this.startingTapeType, this);
    this.updateIcon();
  }
  override destroy() {
    recordingNow.delete(this);
    super.destroy();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`The wire panel is ${this.openPanel ? "opened" : "closed"}.`);
    return out;
  }
  override attackBy(I: Item, user: Mob) {
    if (!this.tape && I instanceof Tape) {
      if (!user.transferItemTo(I, this)) return true;
      this.tape = I;
      user.toChat(`<span class='notice'>You insert ${escapeHtml(I.name)} into ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
    }
    return true;
  }
  eject(user: Mob) {
    const t = this.tape;
    if (!t) return;
    user.toChat(`<span class='notice'>You remove ${escapeHtml(t.name)} from ${escapeHtml(this.name)}.</span>`);
    this.stop(user);
    t.forceMove(user.getTurf());
    user.putInHands(t);
    this.tape = null;
    this.updateIcon();
  }
  /** fire_act(): with no tape in it, mytape.ruin() is a runtime and nothing else happens */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    if (!this.tape) return;
    this.tape.ruin();
    return super.fireAct(exposedTemperature, exposedVolume);
  }
  /** attack_hand(): in your other hand, a click takes the tape out */
  override attackHand(user: Mob) {
    if (this.loc === user) {
      if (this.tape) {
        if (!user.isHolding(this)) return super.attackHand(user);
        this.eject(user);
      }
      return true;
    }
    return super.attackHand(user);
  }
  canUse(user: Mob | null) {
    return !!user && !user.incapacitated();
  }
  override updateIconState() {
    this.iconState = !this.tape ? "taperecorder_empty" : this.recording ? "taperecorder_recording" : this.playing ? "taperecorder_playing" : "taperecorder_idle";
  }

  /** Hear(): the line as the recorder hears it */
  hear(message: string) {
    const t = this.tape;
    if (!t || !this.recording) return;
    t.timestamp.push(t.usedCapacity);
    t.storedinfo.push(`[${mmss(t.usedCapacity)}] ${message}`);
  }

  /** verb/record(): a second of tape every second until it's stopped or the tape runs out */
  record(user: Mob) {
    if (!this.canUse(user)) return;
    const t = this.tape;
    if (!t || t.ruined || this.recording || this.playing) return;
    if (t.usedCapacity >= t.maxCapacity) {
      user.toChat("<span class='notice'>The tape is full.</span>");
      return;
    }
    user.toChat("<span class='notice'>Recording started.</span>");
    this.recording = true;
    recordingNow.add(this);
    this.updateIcon();
    t.timestamp.push(t.usedCapacity);
    t.storedinfo.push(`[${mmss(t.usedCapacity)}] Recording started.`);
    // to stop runtimes when you eject the tape
    let used = t.usedCapacity;
    const max = t.maxCapacity;
    const tick = () => {
      if (this.destroyed) return;
      if (this.recording && used < max) {
        t.usedCapacity++;
        used++;
        this.addTimer(tick, 10);
        return;
      }
      this.recording = false;
      recordingNow.delete(this);
      this.updateIcon();
    };
    tick();
  }

  stop(user: Mob | null) {
    if (user && !this.canUse(user)) return;
    if (this.recording) {
      this.recording = false;
      recordingNow.delete(this);
      const t = this.tape!;
      t.timestamp.push(t.usedCapacity);
      t.storedinfo.push(`[${mmss(t.usedCapacity)}] Recording stopped.`);
      user?.toChat("<span class='notice'>Recording stopped.</span>");
      return;
    }
    if (this.playing) {
      this.playing = false;
      this.getTurf()?.visibleMessage("<font color=Maroon><B>Tape Recorder</B>: Playback stopped.</font>");
    }
    this.updateIcon();
  }

  /** verb/play(). Its loop checks a copy of the tape's used capacity that never changes, so a full tape doesn't play */
  async play(user: Mob) {
    if (!this.canUse(user)) return;
    const t = this.tape;
    if (!t || t.ruined || this.recording || this.playing) return;
    this.playing = true;
    this.updateIcon();
    user.toChat("<span class='notice'>Playing started.</span>");
    const used = t.usedCapacity;
    const max = t.maxCapacity;
    for (let i = 1; used < max; ) {
      const tape = this.tape;
      if (!tape || !this.playing || tape.storedinfo.length < i) break;
      // The tape holds the line as the recorder heard it, chat markup and all: the original's say() let that through
      // as markup, and here speech escapes what it's given, so the recorder says the plain text of it
      this.speak(htmlDecode(tape.storedinfo[i - 1].replace(/<[^>]*>/g, "")));
      if (tape.storedinfo.length < i + 1) {
        this.playsleepseconds = 1;
        await sleep(10);
        this.speak("End of recording.");
      } else this.playsleepseconds = tape.timestamp[i] - tape.timestamp[i - 1];
      if (this.playsleepseconds > 14) {
        await sleep(10);
        this.speak(`Skipping ${this.playsleepseconds} seconds of silence`);
        this.playsleepseconds = 1;
      }
      i++;
      await sleep(10 * this.playsleepseconds);
    }
    this.playing = false;
    this.updateIcon();
  }

  /** say(): out loud, as any speech, so another recorder nearby can pick it up */
  speak(message: string) {
    sendSpeech(this, message, 7, [], null, null);
  }

  override attackSelf(user: Mob) {
    if (!this.tape || this.tape.ruined) return;
    if (this.recording) this.stop(user);
    else this.record(user);
  }

  async printTranscript(user: Mob) {
    if (!this.canUse(user) || !this.tape) return;
    if (!this.canprint) {
      user.toChat("<span class='notice'>The recorder can't print that fast!</span>");
      return;
    }
    if (this.recording || this.playing) return;
    user.toChat("<span class='notice'>Transcript printed.</span>");
    const P = world.spawn<Item & { info: string }>("/obj/item/paper", this.getTurf());
    P.info = paperFromHtml(`<B>Transcript:</B><BR><BR>${this.tape.storedinfo.map((l) => `${l}<BR>`).join("")}`);
    P.name = "paper- 'Transcript'";
    user.putInHands(P);
    this.canprint = false;
    this.addTimer(() => (this.canprint = true), 300);
  }

  /** The Object verbs, for whoever has it on them */
  contextVerbs(user: Mob) {
    if (!this.inInventoryOf(user)) return [];
    return [
      { name: "eject", label: "Eject Tape" },
      { name: "record", label: "Start Recording" },
      { name: "stop", label: "Stop" },
      { name: "play", label: "Play Tape" },
      { name: "print", label: "Print Transcript" },
    ];
  }
  runContextVerb(user: Mob, name: string) {
    if (!this.inInventoryOf(user)) return;
    switch (name) {
      case "eject":
        if (!this.canUse(user) || !this.tape) return;
        return this.eject(user);
      case "record":
        return this.record(user);
      case "stop":
        return this.stop(user);
      case "play":
        return void this.play(user);
      case "print":
        return void this.printTranscript(user);
    }
  }
  /** set src in usr */
  private inInventoryOf(user: Mob) {
    for (let a: Atom | null = this.loc; a; a = a.loc) if (a === user) return true;
    return false;
  }

  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (thing === this.tape) {
      this.tape = null;
      this.updateIcon();
    }
  }
}

// HEAR_1: a recording recorder hears what anyone in view of it says, as it would come out to a listener
world.events.on("hear", (speaker: Atom, message: string, language: string, _kind: string, range: number, source: Atom, spans: string[] = [], mode: string | null = null) => {
  if (!recordingNow.size) return;
  const eavesdrop = mode === MODE_WHISPER || mode === MODE_WHISPER_CRIT ? 1 : 0;
  for (const R of recordingNow) {
    if (R.destroyed || !R.tape || !world.inView(source, R, range + eavesdrop)) continue;
    const heard = eavesdrop && distance(source, R) > range ? stars(message) : message;
    R.hear(composeMessage(R, speaker, language || null, heard, spans, mode));
  }
});
// Hear() from a radio broadcast: a recording recorder within earshot of a radio keeps the rendered line
world.events.on("hearRadio", (radios: readonly (Atom & { canhearRange: number })[], rendered: string) => {
  for (const R of recordingNow) if (R.tape && radios.some((radio) => world.inView(radio, R, radio.canhearRange))) R.hear(rendered);
});

registerType("/obj/item/hand_labeler", HandLabeler);
registerType("/obj/item/hand_labeler/borg", CyborgHandLabeler);
registerType("/obj/item/tape", Tape);
registerType("/obj/item/taperecorder", TapeRecorder);
