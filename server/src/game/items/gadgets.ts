// Little office gadgets: the hand labeler and the tape recorder. Ported from paperwork/handlabeler.dm and
// devices/taperecorder.dm. The detective's best friends (after the flask)
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import { IdCard } from "./items";
import { registerType } from "../../engine/registry";
import { registerUI } from "../ui";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { pick, pThem, pTheyre } from "../util";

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
registerUI("labeler", (p, _a, params) => {
  const l = world.get(Number(params.l));
  if (!(l instanceof HandLabeler) || !p.mob || l.loc !== p.mob) return;
  const str = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 42);
  if (!str) return p.mob.toChat("<span class='warning'>Invalid text!</span>");
  l.label = str;
  p.mob.toChat(`<span class='notice'>You set the text to '${escapeHtml(str)}'.</span>`);
});

// ---- tapes + recorder ----
export class Tape extends Item {
  override type = "/obj/item/tape";
  maxCapacity = 600;
  usedCapacity = 0;
  storedinfo: string[] = [];
  /** seconds-into-the-tape for each line, so playback keeps the pauses */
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
  /** ruin(): the ribbon pulled out; only one overlay however often it's called */
  ruin() {
    if (!this.ruined) this.addOverlay({ icon: this.icon, state: "ribbonoverlay" });
    this.ruined = true;
  }
}
/** Only recorders that are actually recording, so we don't scan the world on every word */
const recordingNow = new Set<TapeRecorder>();
const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export class TapeRecorder extends Item {
  override type = "/obj/item/taperecorder";
  tape: Tape | null = null;
  recording = false;
  playing = false;
  startingTapeType = "/obj/item/tape/random";
  /** fire_act(): fires destroy the tape; with none in it, mytape.ruin() is a runtime and nothing else happens */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    if (!this.tape) return;
    this.tape.ruin();
    return super.fireAct(exposedTemperature, exposedVolume);
  }
  canprint = true;
  private recStart = 0;
  override initialize() {
    super.initialize();
    if (this.startingTapeType && !this.isType("/obj/item/taperecorder/empty")) {
      this.tape = world.spawn<Tape>(this.startingTapeType, this);
    }
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = !this.tape ? "taperecorder_empty" : this.recording ? "taperecorder_recording" : this.playing ? "taperecorder_playing" : "taperecorder_idle";
  }
  /** Seconds of tape used, counting the bit that's recording right now */
  used() {
    if (!this.tape) return 0;
    return this.tape.usedCapacity + (this.recording ? (Date.now() - this.recStart) / 1000 : 0);
  }
  note(line: string) {
    const t = this.tape;
    if (!t) return;
    const u = Math.floor(this.used());
    t.timestamp.push(u);
    t.storedinfo.push(`[${mmss(u)}] ${line}`);
  }
  hear(speaker: Atom, text: string, mode: string) {
    if (!this.recording || !this.tape) return;
    const t = this.getTurf(), s = speaker.getTurf();
    if (!t || !s || t.z !== s.z) return;
    const d = Math.max(Math.abs(t.x - s.x), Math.abs(t.y - s.y));
    if (d > (mode === "whisper" ? 1 : 7) || !world.lineOfSight(s, t)) return;
    this.note(`${speaker.name} ${mode === "whisper" ? "whispers" : "says"}, "${text}"`);
  }
  record(user: Mob | null) {
    if (!this.tape || this.tape.ruined || this.recording || this.playing) return;
    if (this.tape.usedCapacity >= this.tape.maxCapacity) return user?.toChat("<span class='notice'>The tape is full.</span>");
    this.recording = true;
    this.recStart = Date.now();
    recordingNow.add(this);
    this.note("Recording started.");
    user?.toChat("<span class='notice'>Recording started.</span>");
    SSobj.processing.add(this);
    this.updateIcon();
  }
  stop(user: Mob | null) {
    if (this.recording && this.tape) {
      this.note("Recording stopped.");
      this.tape.usedCapacity = Math.min(this.tape.maxCapacity, Math.floor(this.used()));
      this.recording = false;
      user?.toChat("<span class='notice'>Recording stopped.</span>");
    } else if (this.playing) {
      this.playing = false;
      this.say("Playback stopped.");
    }
    this.updateIcon();
  }
  process() {
    if (!this.recording) return PROCESS_KILL;
    if (this.used() >= (this.tape?.maxCapacity ?? 0)) {
      this.stop(null);
      this.say("The tape is full.");
      return PROCESS_KILL;
    }
  }
  async play(user: Mob | null) {
    const t = this.tape;
    if (!t || t.ruined || this.recording || this.playing) return;
    this.playing = true;
    this.updateIcon();
    user?.toChat("<span class='notice'>Playing started.</span>");
    for (let i = 0; i < t.storedinfo.length && this.playing && this.tape === t; i++) {
      this.say(t.storedinfo[i]);
      const gap = i + 1 < t.timestamp.length ? Math.max(1, Math.min(10, t.timestamp[i + 1] - t.timestamp[i])) : 1;
      if (i + 1 < t.timestamp.length && t.timestamp[i + 1] - t.timestamp[i] > 10) this.say(`Skipping ${t.timestamp[i + 1] - t.timestamp[i]} seconds of silence`);
      await new Promise((r) => setTimeout(r, gap * 1000));
    }
    if (this.playing) this.say("End of recording.");
    this.playing = false;
    this.updateIcon();
  }
  printTranscript(user: Mob) {
    if (!this.tape || !this.canprint) return;
    const p = world.spawn<Item & { info: string }>("/obj/item/paper", this.getTurf());
    p.name = "paper- 'Transcript'";
    p.info = `**Transcript:**\n\n${this.tape.storedinfo.join("  \n")}`;
    user.putInHands(p);
    user.toChat("<span class='notice'>Transcript printed.</span>");
    this.canprint = false;
    setTimeout(() => (this.canprint = true), 30_000);
  }
  eject(user: Mob) {
    if (!this.tape) return;
    this.stop(null);
    const t = this.tape;
    this.tape = null;
    t.forceMove(this.getTurf());
    user.putInHands(t);
    user.toChat(`<span class='notice'>You remove ${escapeHtml(t.name)} from ${escapeHtml(this.name)}.</span>`);
    this.updateIcon();
  }
  override attackSelf(user: Mob) {
    if (!this.tape) return user.toChat("<span class='warning'>There's no tape!</span>");
    const opts = [this.recording || this.playing ? { id: "stop", name: "Stop" } : { id: "record", name: "Record" }, { id: "play", name: "Play" }, { id: "print", name: "Print Transcript" }, { id: "eject", name: "Eject Tape" }];
    user.client?.openWindow({ id: `picker:tr${this.id}`, kind: "picker", title: this.name, width: 240, height: 230, data: { ui: "taperecorder", action: "do", arg: "what", extra: { r: this.id }, options: opts } });
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Tape && !this.tape) {
      if (!user.transferItemTo(item, this)) return true;
      this.tape = item;
      user.toChat(`<span class='notice'>You insert ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  override exited(thing: import("../../engine/movable").Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (thing === this.tape) {
      this.recording = this.playing = false;
      this.tape = null;
      this.updateIcon();
    }
  }
}
registerUI("taperecorder", (p, _a, params) => {
  const r = world.get(Number(params.r));
  const m = p.mob;
  if (!(r instanceof TapeRecorder) || !m || !(r.loc === m || m.adjacent(r))) return;
  switch (String(params.what)) {
    case "record": return r.record(m);
    case "stop": return r.stop(m);
    case "play": return void r.play(m);
    case "print": return r.printTranscript(m);
    case "eject": return r.eject(m);
  }
});
world.events.on("hear", (speaker: Atom, text: string, _lang: string, mode: string) => {
  for (const r of recorders()) r.hear(speaker, text, mode);
});
// Hear() from a radio broadcast: a recording recorder within earshot of a radio keeps the rendered line
world.events.on("hearRadio", (radios: readonly (Atom & { canhearRange: number })[], rendered: string) => {
  for (const r of recorders()) if (r.tape && radios.some((R) => world.inView(R, r, R.canhearRange))) r.note(rendered);
});
function recorders() {
  for (const r of recordingNow) if (r.destroyed || !r.recording) recordingNow.delete(r);
  return recordingNow;
}

registerType("/obj/item/hand_labeler", HandLabeler);
registerType("/obj/item/tape", Tape);
registerType("/obj/item/taperecorder", TapeRecorder);
