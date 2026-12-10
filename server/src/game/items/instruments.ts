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
import { TICK_LAG } from "../../engine/datum";
import { Trait } from "../../engine/traits";
import { initial } from "../../engine/typetree";
import { soundFile, soundFileExists } from "../../engine/sound_files";
import { addFingerprint } from "../forensics";
import { applyStatus } from "../status_effects";
import { Living } from "../mobs/living";
import { openUI, updateUIs, closeUIFor, type UIHost } from "../ui";
import { prob, rand } from "../util";
import { defineStatus } from "../status_effects";
import { addMoodEvent } from "../mood";
import { prompts } from "../input";
import { ItemAction } from "../action";
import { Human, speciesPath } from "../mobs/human";
import { fullyReplaceCharacterName, MAX_NAME_LEN } from "../mobs/naming";

const e = escapeHtml;
/** MUSICIAN_HEARCHECK_MINDELAY: deciseconds between working out who can hear the instrument */
const MUSICIAN_HEARCHECK_MINDELAY = 4;
/** MUSIC_MAXLINES and MUSIC_MAXLINECHARS */
const MUSIC_MAXLINES = 300;
const MUSIC_MAXLINECHARS = 50;

/** canUseTopic(instrumentObj, BE_CLOSE, FALSE, NO_TK): only the living (and silicons) get past the base proc */
const canUseTopic = (user: Mob, O: Atom) => (user as Mob & { canUseTopic?(M: Atom, beClose: boolean, noDextery: boolean, noTk: boolean): boolean }).canUseTopic?.(O, true, false, true) ?? false;

/** /datum/song */
export class Song {
  name = "Untitled";
  lines: string[] = [];
  /** delay between notes */
  tempo = 5;
  /** if we're playing */
  playing = false;
  /** if help is open */
  help = false;
  /** if we're in editing mode */
  edit = true;
  /** number of times remaining to repeat */
  repeat = 0;
  /** maximum times we can repeat */
  maxRepeats = 10;
  private lastHearcheck = 0;
  private hearingMobs: Mob[] | null = null;

  constructor(public instrumentDir: string, public instrumentObj: (Atom & UIHost) | null, public instrumentExt = "ogg") {
    this.tempo = this.sanitizeTempo(this.tempo);
  }

  /**
   * playnote(): note is 1-7 for A-G, acc "b", "n" or "#", oct 1-8 (9 for C). Sharps become the flat above, B# and E#
   * the next natural; the file has to exist
   */
  playNote(user: Mob, note: number, acc: string, oct: number) {
    // handle accidental -> B<>C of E<>F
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
    // check octave, C is allowed to go to 9
    if (oct < 1 || (note === 3 ? oct > 9 : oct > 8)) return;
    const soundfile = `sound/instruments/${this.instrumentDir}/${String.fromCharCode(note + 64)}${acc}${oct}.${this.instrumentExt}`;
    // make sure the note exists
    if (!soundFileExists(soundfile)) return;
    const source = this.instrumentObj?.getTurf();
    if (!source) return;
    if (world.time - MUSICIAN_HEARCHECK_MINDELAY > this.lastHearcheck) {
      this.hearingMobs = world.mobsInView(source, 15);
      this.lastHearcheck = world.time;
    }
    for (const M of this.hearingMobs ?? []) {
      if (user instanceof Living && user.hasTrait(Trait.Musician) && M instanceof Living) applyStatus(M, "good_music");
      if (!M.client?.prefs.hearInstruments) continue;
      M.client.sendSound({ file: soundFile(soundfile), volume: 100, x: source.x, y: source.y });
    }
  }

  /** updateDialog(): assumes it's an object in world, override if otherwise */
  updateDialog(_user: Mob | null) {
    if (this.instrumentObj) updateUIs(this.instrumentObj);
  }

  /** shouldStopPlaying(): add special cases to stop in subclasses */
  shouldStopPlaying(user: Mob): boolean {
    if (!this.instrumentObj) return true;
    if (!canUseTopic(user, this.instrumentObj)) return true;
    return !(this.instrumentObj as Atom & { anchored?: boolean }).anchored;
  }

  /** playsong(): every chord of every line, repeat times over */
  async playsong(user: Mob) {
    const sleep = (ds: number) => new Promise((r) => setTimeout(r, ds * 100));
    while (this.repeat >= 0) {
      const curOct = [0, 3, 3, 3, 3, 3, 3, 3];
      const curAcc = ["", "n", "n", "n", "n", "n", "n", "n"];
      for (const line of this.lines) {
        for (const beat of line.toLowerCase().split(",")) {
          const notes = beat.split("/");
          for (const note of notes[0].split("-")) {
            // If the instrument is playing, or special case
            if (!this.playing || this.shouldStopPlaying(user)) {
              this.playing = false;
              this.hearingMobs = null;
              return;
            }
            if (!note.length) continue;
            let curNote = note.charCodeAt(0) - 96;
            if (curNote < 1 || curNote > 7) continue;
            for (const ni of note.slice(1)) {
              const num = Number(ni);
              if (!num) {
                if (ni === "#" || ni === "b" || ni === "n") curAcc[curNote] = ni;
                else if (ni === "s") curAcc[curNote] = "#"; // so shift is never required
              } else curOct[curNote] = num;
            }
            const dizziness = user instanceof Living ? user.dizziness : 0;
            if (dizziness > 0 && prob(dizziness / 2)) curNote = Math.max(1, Math.min(7, curNote + rand(Math.round(-dizziness / 10), Math.round(dizziness / 10))));
            if (dizziness > 0 && prob(dizziness / 5)) {
              if (prob(30)) curAcc[curNote] = "#";
              else if (prob(42)) curAcc[curNote] = "b";
              else if (prob(75)) curAcc[curNote] = "n";
            }
            this.playNote(user, curNote, curAcc[curNote], curOct[curNote]);
          }
          const div = notes.length >= 2 ? Number(notes[1]) : 0;
          await sleep(div ? this.sanitizeTempo(this.tempo / div) : this.tempo);
        }
      }
      this.repeat--;
    }
    this.hearingMobs = null;
    this.playing = false;
    this.repeat = 0;
    this.updateDialog(user);
  }

  /** interact(): the playback controls and the editor */
  html(): string {
    const link = (label: string, params: Record<string, unknown>) => `<A href='#' data-act='topic' data-p='${e(JSON.stringify(params))}'>${label}</A>`;
    let dat = "";
    if (this.lines.length > 0) {
      dat += "<H3>Playback</H3>";
      if (!this.playing) {
        dat += `${link("Play", { play: 1 })} <SPAN CLASS='linkOn'>Stop</SPAN><BR><BR>`;
        dat += "Repeat Song: ";
        dat += this.repeat > 0 ? `${link("-", { repeat: -10 })}${link("-", { repeat: -1 })}` : "<SPAN CLASS='linkOff'>-</SPAN><SPAN CLASS='linkOff'>-</SPAN>";
        dat += ` ${this.repeat} times `;
        dat += this.repeat < this.maxRepeats ? `${link("+", { repeat: 1 })}${link("+", { repeat: 10 })}` : "<SPAN CLASS='linkOff'>+</SPAN><SPAN CLASS='linkOff'>+</SPAN>";
        dat += "<BR>";
      } else {
        dat += `<SPAN CLASS='linkOn'>Play</SPAN> ${link("Stop", { stop: 1 })}<BR>`;
        dat += `Repeats left: <B>${this.repeat}</B><BR>`;
      }
    }
    if (!this.edit) dat += `<BR><B>${link("Show Editor", { edit: 2 })}</B><BR>`;
    else {
      dat += "<H3>Editing</H3>";
      dat += `<B>${link("Hide Editor", { edit: 1 })}</B>`;
      dat += ` ${link("Start a New Song", { newsong: 1 })}`;
      dat += ` ${link("Import a Song", { import: 1 })}<BR><BR>`;
      const bpm = Math.round(600 / this.tempo);
      dat += `Tempo: ${link("-", { tempo: TICK_LAG })} ${bpm} BPM ${link("+", { tempo: -TICK_LAG })}<BR><BR>`;
      let linecount = 0;
      for (const line of this.lines) {
        linecount += 1;
        dat += `Line ${linecount}: ${link("Edit", { modifyline: linecount })} ${link("X", { deleteline: linecount })} ${line}<BR>`;
      }
      dat += `${link("Add Line", { newline: 1 })}<BR><BR>`;
      if (this.help) {
        dat += `<B>${link("Hide Help", { help: 1 })}</B><BR>`;
        dat += `
					Lines are a series of chords, separated by commas (,), each with notes separated by hyphens (-).<br>
					Every note in a chord will play together, with chord timed by the tempo.<br>
					<br>
					Notes are played by the names of the note, and optionally, the accidental, and/or the octave number.<br>
					By default, every note is natural and in octave 3. Defining otherwise is remembered for each note.<br>
					Example: <i>C,D,E,F,G,A,B</i> will play a C major scale.<br>
					After a note has an accidental placed, it will be remembered: <i>C,C4,C,C3</i> is <i>C3,C4,C4,C3</i><br>
					Chords can be played simply by seperating each note with a hyphon: <i>A-C#,Cn-E,E-G#,Gn-B</i><br>
					A pause may be denoted by an empty chord: <i>C,E,,C,G</i><br>
					To make a chord be a different time, end it with /x, where the chord length will be length<br>
					defined by tempo / x: <i>C,G/2,E/4</i><br>
					Combined, an example is: <i>E-E4/4,F#/2,G#/8,B/8,E3-E4/4</i>
					<br>
					Lines may be up to ${MUSIC_MAXLINECHARS} characters.<br>
					A song may only contain up to ${MUSIC_MAXLINES} lines.<br>
					`;
      } else dat += `<B>${link("Show Help", { help: 2 })}</B><BR>`;
    }
    return dat;
  }

  /** ParseSong(): "BPM: x" on the first line sets the tempo; too many lines are cut and too long ones dropped */
  parseSong(text: string, usr: Mob) {
    this.lines = text.split("\n");
    if (this.lines.length) {
      if (this.lines[0].slice(0, 5) === "BPM: ") {
        this.tempo = this.sanitizeTempo(600 / Number(this.lines[0].slice(5)));
        this.lines.splice(0, 1);
      } else this.tempo = this.sanitizeTempo(5); // default 120 BPM
      if (this.lines.length > MUSIC_MAXLINES) {
        usr.toChat("Too many lines!");
        this.lines.splice(MUSIC_MAXLINES);
      }
      let linenum = 1;
      for (const l of [...this.lines]) {
        if (l.length > MUSIC_MAXLINECHARS) {
          usr.toChat(`Line ${linenum} too long!`);
          this.lines.splice(this.lines.indexOf(l), 1);
        } else linenum++;
      }
      this.updateDialog(usr); // make sure updates when complete
    }
  }

  /** Topic() */
  async topic(usr: Mob, href: Record<string, unknown>) {
    const O = this.instrumentObj;
    if (!O) return;
    if (!canUseTopic(usr, O)) {
      closeUIFor(usr, O);
      usr.unsetMachine();
      return;
    }
    addFingerprint(O, usr);
    const num = (k: string) => Number(href[k]);
    if (href.newsong) {
      this.lines = [];
      this.tempo = this.sanitizeTempo(5); // default 120 BPM
      this.name = "";
    } else if (href.import) {
      let t = "";
      do {
        t = escapeHtml((await prompts.text(usr, this.name, "Please paste the entire song, formatted:", Number.MAX_SAFE_INTEGER, t)) ?? "");
        if (!canUseTopic(usr, O)) return;
        if (t.length >= MUSIC_MAXLINES * MUSIC_MAXLINECHARS) {
          const cont = await prompts.choose(usr, "Your message is too long! Would you like to continue editing it?", ["yes", "no"]);
          if (!canUseTopic(usr, O)) return;
          if (cont === "no") break;
        }
      } while (t.length > MUSIC_MAXLINES * MUSIC_MAXLINECHARS);
      this.parseSong(t, usr);
    } else if (href.help) this.help = !!(num("help") - 1);
    else if (href.edit) this.edit = !!(num("edit") - 1);
    // Changing this from a toggle to a number of repeats to avoid infinite loops
    if (href.repeat) {
      // So that people cant keep adding to repeat. If the do it intentionally, it could result in the server crashing
      if (this.playing) return;
      this.repeat += Math.round(num("repeat"));
      if (this.repeat < 0) this.repeat = 0;
      if (this.repeat > this.maxRepeats) this.repeat = this.maxRepeats;
    } else if (href.tempo) this.tempo = this.sanitizeTempo(this.tempo + num("tempo"));
    else if (href.play) {
      this.playing = true;
      void this.playsong(usr);
    } else if (href.newline) {
      let newline = escapeHtml((await prompts.text(usr, O.name, "Enter your line: ", MUSIC_MAXLINECHARS * 10)) ?? "");
      if (!newline || !canUseTopic(usr, O)) return;
      if (this.lines.length > MUSIC_MAXLINES) return;
      if (newline.length > MUSIC_MAXLINECHARS) newline = newline.slice(0, MUSIC_MAXLINECHARS - 1);
      this.lines.push(newline);
    } else if (href.deleteline) {
      const n = Math.round(num("deleteline"));
      if (n > this.lines.length || n < 1) return;
      this.lines.splice(n - 1, 1);
    } else if (href.modifyline) {
      const n = Math.round(num("modifyline"));
      // lines[num] out of range is a runtime in the original
      if (n > this.lines.length || n < 1) return;
      let content = escapeHtml((await prompts.text(usr, O.name, "Enter your line: ", MUSIC_MAXLINECHARS * 10, this.lines[n - 1])) ?? "");
      if (!content || !canUseTopic(usr, O)) return;
      if (content.length > MUSIC_MAXLINECHARS) content = content.slice(0, MUSIC_MAXLINECHARS - 1);
      if (n > this.lines.length || n < 1) return;
      this.lines[n - 1] = content;
    } else if (href.stop) {
      this.playing = false;
      this.hearingMobs = null;
    }
    this.updateDialog(usr);
  }

  /** sanitize_tempo(): at least a tick, in whole ticks */
  sanitizeTempo(newTempo: number): number {
    newTempo = Math.abs(newTempo);
    return Math.max(Math.round(newTempo / TICK_LAG) * TICK_LAG, TICK_LAG);
  }
}

/** /datum/song/handheld: subclass for handheld instruments, like violin */
export class HandheldSong extends Song {
  override updateDialog(user: Mob | null) {
    if (user) (this.instrumentObj as Instrument | null)?.interact(user);
  }

  override shouldStopPlaying(): boolean {
    if (!this.instrumentObj) return true;
    return !(this.instrumentObj.loc instanceof Living);
  }
}

/** /obj/structure/piano: the space minimoog, or the space piano */
export class Piano extends Structure implements UIHost {
  override type = "/obj/structure/piano";
  song!: Song;
  uiKind = "browse";
  uiSize: [number, number] = [700, 500];
  override initialize() {
    super.initialize();
    this.song = new Song("piano", this);
    if (prob(50) && this.iconState === initial(this.type, "icon_state")) {
      this.name = "space minimoog";
      this.desc = "This is a minimoog, like a space piano, but more spacey!";
      this.iconState = "minimoog";
    } else {
      this.name = "space piano";
      this.desc = "This is a space piano, like a regular piano, but always in tune! Even if the musician isn't.";
      this.iconState = "piano";
    }
  }
  override destroy() {
    this.song.playing = false;
    this.song.instrumentObj = null;
    super.destroy();
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    this.interact(user);
    return true;
  }
  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  interact(user: Mob) {
    this.uiInteract(user);
  }
  /** ui_interact(): only bolted down, and only for hands that can play it */
  uiInteract(user: Mob | null) {
    if (!user || !this.anchored) return;
    if (!user.isAdvancedToolUser()) {
      user.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
      return 1;
    }
    user.setMachine(this);
    openUI(user, this);
  }
  override async wrenchAct(user: Mob, I: Item) {
    await this.defaultUnfastenWrench(user, I, 40);
    return true;
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    return { html: this.song.html() };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "topic") void this.song.topic(user, params);
    return false;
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
    this.song = new HandheldSong(this.instrumentId, this, this.instrumentExt);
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
    user.setMachine(this);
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
    if (action === "topic") void this.song.topic(user, params);
    return false;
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
    this.song.instrumentExt = PianoSynth.INS_TYPES[name];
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

registerType("/obj/structure/piano", Piano);
registerType("/obj/item/instrument", Instrument);
registerType("/obj/item/instrument/piano_synth", PianoSynth);
registerType("/obj/item/instrument/harmonica", Harmonica);
for (const t of Object.keys(SPECTRAL_NOTES)) registerType(t, SpectralInstrument);
