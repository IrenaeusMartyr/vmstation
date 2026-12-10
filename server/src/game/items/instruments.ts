// Instruments. Ported from game/objects/structures/musician.dm and items/devices/instruments.dm: write a song as
// lines of chords ("C,D,E-G/2"), set the tempo, and play it on a piano or any handheld instrument for everyone in
// earshot. Notes remember their accidental and octave, a chord can be held longer or shorter with /x, and a
// dizzy musician hits a few wrong notes
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { openUI, updateUIs, registerUI, type UIHost } from "../ui";
import { prob, rand } from "../util";
import { defineStatus } from "../status_effects";
import { addMoodEvent } from "../mood";
import { prompts } from "../input";
import { ItemAction } from "../action";
import { Human, speciesPath } from "../mobs/human";
import { fullyReplaceCharacterName, MAX_NAME_LEN } from "../mobs/naming";

const e = escapeHtml;
const MAX_LINES = 300;
const MAX_LINE_CHARS = 50;
const sanitizeTempo = (t: number) => Math.max(1, Math.min(600, Math.round(Math.abs(t)) || 5));

/** /datum/song */
export class Song {
  name = "Untitled";
  lines: string[] = [];
  tempo = 5; // deciseconds between chords
  playing = false;
  edit = true;
  help = false;
  repeat = 0;
  maxRepeats = 10;
  constructor(public instrumentDir: string, public instrument: Atom, public ext = "ogg") {}

  /** playnote(): normalise sharps to flats, and play the file if that note exists */
  playNote(user: Mob, note: number, acc: string, oct: number) {
    if (acc === "b" && (note === 3 || note === 6)) {
      if (note === 3) oct--;
      note--;
      acc = "n";
    } else if (acc === "#" && (note === 2 || note === 5)) {
      if (note === 2) oct++;
      note++;
      acc = "n";
    } else if (acc === "#" && note === 7) {
      note = 1;
      acc = "b";
    } else if (acc === "#") {
      acc = "b";
      note++;
    }
    if (oct < 1 || (note === 3 ? oct > 9 : oct > 8)) return;
    // Browsers can't play the original .mid samples, so every instrument plays its .ogg set
    const file = `sound/instruments/${this.instrumentDir}/${String.fromCharCode(note + 64)}${acc}${oct}.ogg`;
    // Only those with SOUND_INSTRUMENTS on hear it
    const T = this.instrument.getTurf();
    if (T) {
      for (const M of world.mobsInView(this.instrument, 15)) {
        if (M.client?.prefs.hearInstruments) M.client.sendSound({ file: file.replace(/\.ogg$/, ""), volume: 100, x: T.x, y: T.y });
      }
    }
    // A trained musician's playing soothes everyone listening (STATUS_EFFECT_GOOD_MUSIC)
    if (user instanceof Living && user.hasTrait("musician" as never)) {
      for (const m of world.mobsInView(this.instrument, 15)) if (m instanceof Living) world.events.emit("applyStatus", m, "good_music");
    }
  }
  shouldStop(user: Mob) {
    const i = this.instrument;
    if (i.destroyed || !user.adjacent(i) && !user.holds(i) || user.incapacitated()) return true;
    // A piano has to be bolted down to be played
    return i instanceof Piano && !i.anchored;
  }
  async play(user: Mob) {
    this.playing = true;
    updateUIs(this.instrument as Atom & UIHost);
    const sleep = (ds: number) => new Promise((r) => setTimeout(r, ds * 100));
    while (this.repeat >= 0) {
      const curOct = [0, 3, 3, 3, 3, 3, 3, 3];
      const curAcc = ["", "n", "n", "n", "n", "n", "n", "n"];
      for (const line of this.lines) {
        for (const beat of line.toLowerCase().split(",")) {
          const parts = beat.split("/");
          for (const raw of parts[0].split("-")) {
            if (!this.playing || this.shouldStop(user)) {
              this.playing = false;
              updateUIs(this.instrument as Atom & UIHost);
              return;
            }
            if (!raw.length) continue;
            let n = raw.charCodeAt(0) - 96;
            if (n < 1 || n > 7) continue;
            for (const ch of raw.slice(1)) {
              const num = Number(ch);
              if (!num) {
                if (ch === "#" || ch === "b" || ch === "n") curAcc[n] = ch;
                else if (ch === "s") curAcc[n] = "#"; // so shift is never required
              } else curOct[n] = num;
            }
            const dizzy = user instanceof Living ? user.dizziness : 0;
            if (dizzy > 0 && prob(dizzy / 2)) n = Math.max(1, Math.min(7, n + rand(Math.round(-dizzy / 10), Math.round(dizzy / 10))));
            if (dizzy > 0 && prob(dizzy / 5)) curAcc[n] = prob(30) ? "#" : prob(42) ? "b" : prob(75) ? "n" : curAcc[n];
            this.playNote(user, n, curAcc[n], curOct[n]);
          }
          const div = Number(parts[1]);
          await sleep(parts.length >= 2 && div ? sanitizeTempo(this.tempo / div) : this.tempo);
        }
      }
      this.repeat--;
    }
    this.playing = false;
    this.repeat = 0;
    updateUIs(this.instrument as Atom & UIHost);
  }
  /** ParseSong(): "BPM: 120" on the first line sets the tempo */
  parse(text: string, user: Mob) {
    let lines = text.split("\n");
    if (lines[0]?.startsWith("BPM: ")) {
      this.tempo = sanitizeTempo(600 / (Number(lines[0].slice(5)) || 120));
      lines = lines.slice(1);
    } else this.tempo = 5;
    if (lines.length > MAX_LINES) {
      user.toChat("Too many lines!");
      lines = lines.slice(0, MAX_LINES);
    }
    this.lines = lines.filter((l, i) => {
      if (l.length <= MAX_LINE_CHARS) return true;
      user.toChat(`Line ${i + 1} too long!`);
      return false;
    });
  }
  html() {
    const link = (label: string, act: string, p: Record<string, unknown> = {}, prompt?: string) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'${prompt ? ` data-prompt='${e(prompt)}'` : ""}>${label}</a>`;
    let dat = "";
    if (this.lines.length) {
      dat += "<h3>Playback</h3>";
      if (!this.playing) {
        dat += `${link("Play", "play")} <span class='linkOn'>Stop</span><br><br>Repeat Song: `;
        dat += this.repeat > 0 ? `${link("-", "repeat", { n: -10 })}${link("-", "repeat", { n: -1 })}` : "<span class='linkOff'>-</span><span class='linkOff'>-</span>";
        dat += ` ${this.repeat} times `;
        dat += this.repeat < this.maxRepeats ? `${link("+", "repeat", { n: 1 })}${link("+", "repeat", { n: 10 })}` : "<span class='linkOff'>+</span><span class='linkOff'>+</span>";
        dat += "<br>";
      } else dat += `<span class='linkOn'>Play</span> ${link("Stop", "stop")}<br>Repeats left: <b>${this.repeat}</b><br>`;
    }
    if (!this.edit) dat += `<br><b>${link("Show Editor", "edit", { on: 1 })}</b><br>`;
    else {
      dat += `<h3>Editing</h3><b>${link("Hide Editor", "edit", { on: 0 })}</b> ${link("Start a New Song", "newsong")} ${link("Import a Song", "import")}<br><br>`;
      dat += `Tempo: ${link("-", "tempo", { d: 1 })} ${Math.round(600 / this.tempo)} BPM ${link("+", "tempo", { d: -1 })}<br><br>`;
      this.lines.forEach((l, i) => (dat += `Line ${i + 1}: ${link("Edit", "modifyline", { n: i }, "Enter your line:")} ${link("X", "deleteline", { n: i })} ${e(l)}<br>`));
      dat += `${link("Add Line", "newline", {}, "Enter your line:")}<br><br>`;
      if (this.help) {
        dat += `<b>${link("Hide Help", "help", { on: 0 })}</b><br>`;
        dat += "Lines are a series of chords, separated by commas (,), each with notes separated by hyphens (-).<br>Every note in a chord will play together, with chord timed by the tempo.<br><br>Notes are played by the names of the note, and optionally, the accidental, and/or the octave number.<br>By default, every note is natural and in octave 3. Defining otherwise is remembered for each note.<br>Example: <i>C,D,E,F,G,A,B</i> will play a C major scale.<br>After a note has an accidental placed, it will be remembered: <i>C,C4,C,C3</i> is <i>C3,C4,C4,C3</i><br>Chords can be played simply by seperating each note with a hyphon: <i>A-C#,Cn-E,E-G#,Gn-B</i><br>A pause may be denoted by an empty chord: <i>C,E,,C,G</i><br>To make a chord be a different time, end it with /x, where the chord length will be length<br>defined by tempo / x: <i>C,G/2,E/4</i><br>Combined, an example is: <i>E-E4/4,F#/2,G#/8,B/8,E3-E4/4</i><br><br>";
        dat += `Lines may be up to ${MAX_LINE_CHARS} characters.<br>A song may only contain up to ${MAX_LINES} lines.<br>`;
      } else dat += `<b>${link("Show Help", "help", { on: 1 })}</b><br>`;
    }
    return dat;
  }
  act(user: Mob, action: string, params: Record<string, unknown>) {
    const value = String(params.value ?? "");
    switch (action) {
      case "newsong":
        this.lines = [];
        this.tempo = 5;
        this.name = "";
        return true;
      case "import":
        user.client?.openWindow({ id: "songimport", kind: "textinput", title: "Import a Song", width: 420, height: 320, data: { ui: "instrument", action: "import", arg: "text", extra: { id: this.instrument.id }, prompt: "Please paste the entire song, formatted:", maxLength: MAX_LINES * (MAX_LINE_CHARS + 1) } });
        return false;
      case "help":
        this.help = !!Number(params.on);
        return true;
      case "edit":
        this.edit = !!Number(params.on);
        return true;
      case "repeat":
        if (this.playing) return false;
        this.repeat = Math.max(0, Math.min(this.maxRepeats, this.repeat + Math.round(Number(params.n) || 0)));
        return true;
      case "tempo":
        this.tempo = sanitizeTempo(this.tempo + Math.sign(Number(params.d) || 0));
        return true;
      case "play":
        if (this.playing || !this.lines.length) return false;
        void this.play(user);
        return true;
      case "stop":
        this.playing = false;
        return true;
      case "newline":
        if (this.lines.length >= MAX_LINES || !value) return false;
        this.lines.push(value.slice(0, MAX_LINE_CHARS));
        return true;
      case "deleteline": {
        const n = Math.round(Number(params.n));
        if (n >= 0 && n < this.lines.length) this.lines.splice(n, 1);
        return true;
      }
      case "modifyline": {
        const n = Math.round(Number(params.n));
        if (n < 0 || n >= this.lines.length || !value) return false;
        this.lines[n] = value.slice(0, MAX_LINE_CHARS);
        return true;
      }
    }
    return false;
  }
}

/** The piano (and the minimoog): has to be wrenched down to play */
export class Piano extends Structure implements UIHost {
  override type = "/obj/structure/piano";
  song!: Song;
  uiKind = "browse";
  uiSize: [number, number] = [700, 500];
  override initialize() {
    super.initialize();
    this.song = new Song("piano", this);
    if (this.isType("/obj/structure/piano/unanchored")) this.anchored = false;
  }
  override attackHand(user: Mob) {
    if (!this.anchored) return user.toChat("<span class='warning'>The piano must be anchored to the floor before you can play it.</span>"), true;
    openUI(user, this);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench")) {
      user.toChat(`<span class='notice'>You begin to ${this.anchored ? "loosen" : "tighten"} ${e(this.name)} to the floor...</span>`);
      void item.useTool(this, user, 40, 100).then((ok: boolean) => {
        if (!ok) return;
        this.anchored = !this.anchored;
        user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)} to the floor.</span>`);
      });
      return true;
    }
    return super.attackBy(item, user);
  }
  uiTitle() {
    return this.name;
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this) && !user.incapacitated();
  }
  uiData() {
    return { html: this.song.html() };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    return this.song.act(user, action, params);
  }
}

/** Handheld instruments: violin, guitar, saxophone, trombone, harmonica, accordion, recorder, bike horn... */
export class Instrument extends Item implements UIHost {
  override type = "/obj/item/instrument";
  instrumentId = "generic";
  instrumentExt = "mid";
  song!: Song;
  uiKind = "browse";
  uiSize: [number, number] = [700, 500];
  override initialize() {
    super.initialize();
    this.song = new Song(this.instrumentId, this, this.instrumentExt);
  }
  /** actions_types: the harmonica's and the synthesizer's button */
  protected action: ItemAction | null = null;
  override destroy() {
    // QDEL_NULL(song)
    if (this.song) this.song.playing = false;
    this.action?.qdel();
    this.action = null;
    super.destroy();
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "in_backpack" && slot !== "legcuffed") this.action?.grant(user);
  }
  override dropped(user: Mob) {
    this.action?.remove(user);
    super.dropped(user);
  }
  uiActionClick() {}
  override attackSelf(user: Mob) {
    if (!user.isAdvancedToolUser()) {
      user.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
      return;
    }
    this.interact(user);
  }
  /** interact() and ui_interact(): only someone living, conscious, free and standing */
  interact(user: Mob) {
    if (!(user instanceof Living) || user.stat || user.restrained() || user.lying) return;
    openUI(user, this);
  }
  uiTitle() {
    return this.name;
  }
  uiCanUse(user: Mob) {
    // A pAI plays the synthesizer built into it
    return (user.holds(this) || this.loc === user || user.adjacent(this)) && !user.incapacitated();
  }
  uiData() {
    return { html: this.song.html() };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    return this.song.act(user, action, params);
  }
}

/** The synthesizer: one instrument that can sound like most of the others (no electric guitar) */
export class PianoSynth extends Instrument {
  override type = "/obj/item/instrument/piano_synth";
  override initialize() {
    super.initialize();
    this.action = new SynthSwitchAction(this);
  }
  static readonly INS_TYPES: Record<string, string> = { accordion: "mid", bikehorn: "ogg", glockenspiel: "mid", guitar: "ogg", harmonica: "mid", piano: "ogg", recorder: "mid", saxophone: "mid", trombone: "mid", violin: "mid", xylophone: "mid" };
  changeInstrument(name = "piano") {
    this.song.instrumentDir = name;
    this.song.ext = PianoSynth.INS_TYPES[name];
  }
  /** selectInstrument(): shared by the synth's action button and the pAI's software panel */
  async selectInstrument(user: Mob) {
    const chosen = await prompts.choose(user, "Choose the type of instrument you want to use", Object.keys(PianoSynth.INS_TYPES));
    if (!chosen || !PianoSynth.INS_TYPES[chosen]) return;
    this.changeInstrument(chosen);
  }
}

/** /datum/action/item_action/instrument: plays it from the button */
class InstrumentAction extends ItemAction {
  override name = "Use Instrument";
  override desc = "Use the instrument specified";
  constructor(override readonly target: Instrument) {
    super(target);
  }
  override trigger(): boolean {
    if (this.owner) this.target.interact(this.owner);
    return false;
  }
}
/** /datum/action/item_action/synthswitch */
class SynthSwitchAction extends ItemAction {
  override name = "Change Synthesizer Instrument";
  override desc = "Change the type of instrument your synthesizer is playing as.";
  constructor(override readonly target: PianoSynth) {
    super(target);
  }
  override trigger(): boolean {
    if (this.owner) void this.target.selectInstrument(this.owner);
    return true;
  }
}

/** /obj/item/instrument/harmonica: talking stops the tune */
export class Harmonica extends Instrument {
  override type = "/obj/item/instrument/harmonica";
  /** Who it signed up to hear speak (COMSIG_MOB_SAY) */
  listeningTo: Mob | null = null;
  override initialize() {
    super.initialize();
    this.action = new InstrumentAction(this);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.listeningTo = user;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.listeningTo === user) this.listeningTo = null;
  }
  /** handle_speech() */
  handleSpeech() {
    if (this.song.playing && this.loc?.isType("/mob")) {
      (this.loc as Mob).toChat("<span class='warning'>You stop playing the harmonica to talk...</span>");
      this.song.playing = false;
    }
  }
}
world.events.on("mobSay", (M: Mob) => {
  for (const I of M.contents) if (I instanceof Harmonica && I.listeningTo === M) I.handleSpeech();
});

/** The skeleton species and the ones the doot can't make lose the will to live: is_species() is an istype check */
function speciesIs(H: Human, id: string) {
  const have = speciesPath(H.speciesId);
  const want = speciesPath(id);
  return !!have && !!want && (have === want || have.startsWith(`${want}/`));
}
const BONELESS = ["skeleton", "golem", "android", "jelly"];

/** /datum/component/spooky: the spectral brass section. Skeletons play it in peace; anyone else is hurt by it, and
 * whoever it hits, or plays it, past 95 stamina loss becomes a skeleton */
class Spooky {
  /** too_spooky: will it spawn a new instrument? */
  tooSpooky = true;

  spectralAttack(C: Mob, user: Mob) {
    // this weapon wasn't meant for mortals
    if (user instanceof Human && !speciesIs(user, "skeleton")) {
      user.adjustStaminaLoss(35);
      user.jitter(35);
      user.stuttering = 20;
      if (user.getStaminaLoss() > 95) {
        user.toChat("<font color ='red', size ='4'><B>Your ears weren't meant for this spectral sound.</B></font>");
        this.spectralChange(user);
      }
      return;
    }
    if (C instanceof Human) {
      // undeads are unaffected by the spook-pocalypse
      if (speciesIs(C, "skeleton")) return;
      // zombies can't resist the doot
      if (speciesIs(C, "zombie")) {
        C.adjustStaminaLoss(25);
        C.paralyze(15);
      }
      C.jitter(35);
      C.stuttering = 20;
      // boneless humanoids don't lose the will to live
      if (!BONELESS.some((id) => speciesIs(C, id))) C.adjustStaminaLoss(25);
      C.toChat("<font color='red' size='4'><B>DOOT</B></font>");
      this.spectralChange(C);
    } else if (C instanceof Living) {
      // the sound will spook monkeys
      C.jitter(15);
      C.stuttering = 20;
    }
  }

  spectralChange(H: Human) {
    if (H.getStaminaLoss() <= 95 || BONELESS.some((id) => speciesIs(H, id))) return;
    H.paralyze(20);
    H.setSpecies("skeleton");
    H.visibleMessage(`<span class='warning'>${e(H.name)} has given up on life as a mortal.</span>`);
    const T = H.getTurf();
    if (this.tooSpooky) {
      if (prob(30)) world.spawn("/obj/item/instrument/saxophone/spectral", T);
      else if (prob(30)) world.spawn("/obj/item/instrument/trumpet/spectral", T);
      else if (prob(30)) world.spawn("/obj/item/instrument/trombone/spectral", T);
      else H.toChat("The spooky gods forgot to ship your instrument. Better luck next unlife.");
    }
    H.toChat("<B>You are the spooky skeleton!</B>");
    H.toChat("A new life and identity has begun. Help your fellow skeletons into bringing out the spooky-pocalypse. You haven't forgotten your past life, and are still beholden to  past loyalties.");
    // time for a new name!
    void this.changeName(H);
  }

  async changeName(H: Human) {
    const raw = await prompts.text(H, H.realName, "Enter your new skeleton name", MAX_NAME_LEN, "");
    const t = raw ? raw.replace(/<[^>]*>/g, "").trim() : "";
    fullyReplaceCharacterName(H, null, t || "spooky skeleton");
  }
}

/** The spectral trumpet, saxophone and trombone: each plays its own note as it hits */
export class SpectralInstrument extends Instrument {
  override type = "/obj/item/instrument/trumpet/spectral";
  private readonly spooky = new Spooky();
  override attack(C: Mob, user: Mob) {
    this.loc?.playSound(SPECTRAL_NOTES[this.type] ?? "", 100, true, -1);
    this.spooky.spectralAttack(C, user);
    return super.attack(C, user);
  }
}
const SPECTRAL_NOTES: Record<string, string> = {
  "/obj/item/instrument/trumpet/spectral": "sound/instruments/trombone/En4.mid",
  "/obj/item/instrument/saxophone/spectral": "sound/instruments/saxophone/En4.mid",
  "/obj/item/instrument/trombone/spectral": "sound/instruments/trombone/Cn4.mid",
};

/** good_music: six seconds of calm, refreshed by every note */
defineStatus({
  id: "good_music",
  duration: 60,
  tickInterval: 10,
  statusType: "refresh",
  tick: (s) => {
    const o = s.owner;
    o.dizziness = Math.max(0, o.dizziness - 2);
    o.jitteriness = Math.max(0, o.jitteriness - 2);
    o.confused = Math.max(0, o.confused - 1);
    addMoodEvent(o, "goodmusic", "goodmusic");
  },
});

registerUI("instrument", (p, action, params) => {
  const host = world.get(Number(params.id)) as (Piano | Instrument) | undefined;
  if (!p.mob || !host || !(host instanceof Piano || host instanceof Instrument) || action !== "import") return;
  host.song.parse(String(params.text ?? ""), p.mob);
  updateUIs(host);
});

registerType("/obj/structure/piano", Piano);
registerType("/obj/item/instrument", Instrument);
registerType("/obj/item/instrument/piano_synth", PianoSynth);
registerType("/obj/item/instrument/harmonica", Harmonica);
for (const t of Object.keys(SPECTRAL_NOTES)) registerType(t, SpectralInstrument);
