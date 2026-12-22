// radio.dm, headset.dm, intercom.dm, encryptionkey.dm and wires/radio.dm: radios try a subspace transmission through
// the telecomms network first; anything but a headset falls back to a mundane broadcast on its own level if nothing
// came back. Encryption keys open the department channels, and a radio with its microphone on sends what it hears
import { Item, ITALICS, REDUCE_RANGE, type ItemAttachment } from "../engine/item";
import { Mob } from "../engine/mob";
import { Movable, distance } from "../engine/movable";
import type { Atom } from "../engine/atom";
import { escapeHtml, EmpProtect } from "../engine/atom";
import { registerType } from "../engine/registry";
import { world } from "../engine/world";
import { initial, isSubtype, typeExists } from "../engine/typetree";
import { SSobj } from "../controllers/subsystems";
import { POWER_EQUIP } from "../engine/area";
import { Wires, WIRE_RX, WIRE_SIGNAL, WIRE_TX } from "./wires";
import { openUI, type UIHost } from "./ui";
import { prompts } from "./input";
import { englishList } from "./util";
import { addFingerprint, makeBloodProof } from "./forensics";
import {
  CHANNEL_TOKENS, FREQ_CENTCOM, FREQ_COMMON, FREQ_CTF_BLUE, FREQ_CTF_RED, FREQ_SYNDICATE, MAX_FREE_FREQ, MAX_FREQ, MIN_FREE_FREQ, MIN_FREQ,
  MODE_TOKEN_BINARY, MODE_TOKEN_DEPARTMENT, RADIO_CHANNELS, RADIO_KEY_COMMON, Transmission, addRadio, formatFrequency, removeRadio, removeRadioAll,
  sanitizeFrequency,
} from "./communications";
import { VirtualSpeaker, VocalSignal, type Carried } from "./broadcasting";
import { MODE_DEPARTMENT, MODE_INTERCOM, MODE_L_HAND, MODE_R_HAND, MODE_WHISPER, MODE_WHISPER_CRIT, SPAN_COMMAND, stars } from "./speech";
import { SSticker } from "./ticker";
import { isFrontier } from "./frontier/mode";
import { isStationLevel } from "./levels";

/** The listening bit of a channel's setting */
const FREQ_LISTENING = 1;
/** The station's department channels, supply's to security's */
const STATION_CHANNELS = new Set([1347, 1349, 1351, 1353, 1355, 1357, 1359]);
const e = escapeHtml;

/** /obj/item/encryptionkey */
export class EncryptionKey extends Item {
  override type = "/obj/item/encryptionkey";
  translateBinary = false;
  syndie = false;
  independent = false;
  /** channel name to its on/off setting */
  channels: Record<string, number> = {};

  override initialize() {
    super.initialize();
    // An empty DM list
    if (Array.isArray(this.channels)) this.channels = {};
    if (!Object.keys(this.channels).length) this.desc = "An encryption key for a radio headset.  Has no special codes in it. You should probably tell a coder!";
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    const names = Object.keys(this.channels);
    if (names.length) l.push(`<span class='notice'>It can access the following channels; ${names.map((i) => `${CHANNEL_TOKENS[i]} - ${i.toLowerCase()}`).join(", ")}.</span>`);
    return l;
  }
}

/** Something attached to a radio that wants to know when it's retuned (the uplink) */
export interface RadioAttachment extends ItemAttachment {
  /** COMSIG_RADIO_NEW_FREQUENCY */
  frequencyChanged?(frequency: number): void;
}

/** Not in the original: what becomes of a frontier crew's signal on its way (frontier/wireless.ts). `open` is whether it
 *  goes out at all, `carry` what of it gets to which radios */
export const airwaves = {
  open: (_from: Radio, _signal: VocalSignal, _by: Atom): boolean => true,
  carry: (_from: Radio, signal: VocalSignal, radios: Radio[]): Carried[] => [{ radios, message: signal.data.message ?? "" }],
};

/** GLOB.active_jammers */
const activeJammers = new Set<Jammer>();

/** /datum/wires/radio */
class RadioWires extends Wires {
  override holderType = "/obj/item/radio";
  override properName = "Radio";
  constructor(private readonly R: Radio) {
    super(R, [WIRE_SIGNAL, WIRE_RX, WIRE_TX]);
    this.setup();
  }
  override interactable(_user: Mob) {
    return this.R.unscrewed;
  }
  override onPulse(index: string) {
    const R = this.R;
    switch (index) {
      case WIRE_SIGNAL:
        R.listening = !R.listening;
        R.broadcasting = R.listening;
        break;
      case WIRE_RX:
        R.listening = !R.listening;
        break;
      case WIRE_TX:
        R.broadcasting = !R.broadcasting;
        break;
    }
  }
}

/** Every radio, for the ones with their microphones on */
const radios = new Set<Radio>();

/** /obj/item/radio: the station bounced radio and everything built on it */
export class Radio extends Item implements UIHost {
  override type = "/obj/item/radio";
  on = true;
  frequency = FREQ_COMMON;
  /** The range around the radio in which mobs can hear what it receives */
  canhearRange = 3;
  /** The number of EMPs currently stacked */
  emped = 0;
  /** Whether the radio will transmit dialogue it hears nearby */
  broadcasting = false;
  /** Whether the radio is currently receiving */
  listening = true;
  /** If true, the transmit wire starts cut */
  prisonRadio = false;
  /** Whether the wires are accessible. Toggled with a screwdriver */
  unscrewed = false;
  /** Access to the full spectrum */
  freerange = false;
  /** Transmits and receives on subspace exclusively */
  subspaceTransmission = false;
  /** subspace_transmission can be toggled at will */
  subspaceSwitchable = false;
  /** Frequency lock, to stop the user untuning specialist radios */
  freqlock = false;
  /** Broadcasts are large and bold */
  useCommand = false;
  /** use_command can be toggled at will */
  command = false;
  keyslot: EncryptionKey | string | null = null;
  /** Can hear the special binary channel */
  translateBinary = false;
  /** Can say and hear on the special CentCom channel */
  independent = false;
  /** Hears all well-known channels automatically, and can say and hear on the Syndicate channel */
  syndie = false;
  /** channel name to its setting (FREQ_LISTENING); the first is the current department (:h) */
  channels: Record<string, number> = {};
  secureRadioConnections: Record<string, number | undefined> = {};
  wires: RadioWires | null = null;
  override get empProtection() {
    return EmpProtect.Wires;
  }

  override initialize() {
    // "keyslot = new /obj/item/encryptionkey/..." is made with the radio, nowhere in particular
    for (const k of ["keyslot", "keyslot2"] as const) {
      const self = this as unknown as Record<string, unknown>;
      const v = self[k];
      if (typeof v === "string" && typeExists(v)) self[k] = world.spawn<EncryptionKey>(v, null);
    }
    if (Array.isArray(this.channels)) this.channels = {};
    this.wires = new RadioWires(this);
    // OH GOD WHY
    if (this.prisonRadio) this.wires.cut(WIRE_TX);
    this.secureRadioConnections = {};
    super.initialize();
    radios.add(this);
    this.frequency = sanitizeFrequency(this.frequency, this.freerange);
    this.setFrequency(this.frequency);
    for (const chName of Object.keys(this.channels)) this.secureRadioConnections[chName] = addRadio(this, RADIO_CHANNELS[chName]);
  }

  override destroy() {
    // Just to be sure
    removeRadioAll(this);
    radios.delete(this);
    this.wires?.destroy();
    this.wires = null;
    if (this.keyslot instanceof Item) this.keyslot.qdel();
    this.keyslot = null;
    super.destroy();
  }

  /** set_frequency() */
  setFrequency(newFrequency: number) {
    for (const attachment of this.attachments as RadioAttachment[]) attachment.frequencyChanged?.(newFrequency);
    removeRadio(this, this.frequency);
    this.frequency = addRadio(this, newFrequency) as number;
  }

  /** recalculateChannels(): the channels of the key */
  recalculateChannels() {
    this.channels = {};
    this.translateBinary = false;
    this.syndie = false;
    this.independent = false;
    const key = this.keyslot;
    if (key instanceof EncryptionKey) {
      for (const chName of Object.keys(key.channels)) if (!(chName in this.channels)) this.channels[chName] = key.channels[chName];
      if (key.translateBinary) this.translateBinary = true;
      if (key.syndie) this.syndie = true;
      if (key.independent) this.independent = true;
    }
    for (const chName of Object.keys(this.channels)) this.secureRadioConnections[chName] = addRadio(this, RADIO_CHANNELS[chName]);
  }

  /** make_syndie(): turns a normal radio into a syndicate radio */
  makeSyndie() {
    if (this.keyslot instanceof Item) this.keyslot.qdel();
    this.keyslot = world.spawn<EncryptionKey>("/obj/item/encryptionkey/syndicate", null);
    this.syndie = true;
    this.recalculateChannels();
  }

  /** interact(): an open radio's wires, otherwise its window */
  interact(user: Mob) {
    if (this.unscrewed && !user.isType("/mob/living/silicon/ai")) {
      this.wires?.interact(user);
      addFingerprint(this, user);
    } else openUI(user, this);
  }

  override attackSelf(user: Mob) {
    this.interact(user);
  }

  // ---- the tgui window ----
  uiKind = "radio";
  uiSize: [number, number] = [370, 220];
  uiTitle() {
    return this.name;
  }
  /** GLOB.inventory_state: only what the user carries */
  uiCanUse(user: Mob) {
    return this.loc === user;
  }
  uiData(_user: Mob) {
    const channels: Record<string, number> = {};
    for (const channel of Object.keys(this.channels)) channels[channel] = this.channels[channel] & FREQ_LISTENING;
    return {
      broadcasting: this.broadcasting,
      listening: this.listening,
      frequency: this.frequency,
      minFrequency: this.freerange ? MIN_FREE_FREQ : MIN_FREQ,
      maxFrequency: this.freerange ? MAX_FREE_FREQ : MAX_FREQ,
      freqlock: this.freqlock,
      channels,
      command: this.command,
      useCommand: this.useCommand,
      subspace: this.subspaceTransmission,
      subspaceSwitchable: this.subspaceSwitchable,
      headset: false,
    };
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "frequency": {
        if (this.freqlock) return false;
        let tune: unknown = params.tune;
        const adjust = Number(params.adjust) || 0;
        let ok = false;
        if (tune === "input") {
          const min = formatFrequency(this.freerange ? MIN_FREE_FREQ : MIN_FREQ);
          const max = formatFrequency(this.freerange ? MAX_FREE_FREQ : MAX_FREQ);
          let typed = await prompts.num(user, this.name, `Tune frequency (${min}-${max}):`, Number(formatFrequency(this.frequency)));
          if (typed !== null && this.uiCanUse(user)) {
            // allow typing 144.7 to get 1447
            if (typed < MIN_FREE_FREQ && typed <= MAX_FREE_FREQ / 10) typed *= 10;
            tune = typed;
            ok = true;
          }
        } else if (adjust) {
          tune = this.frequency + adjust * 10;
          ok = true;
        } else if (tune !== undefined && tune !== null && !isNaN(Number(tune))) {
          tune = Number(tune) * 10;
          ok = true;
        }
        if (ok) this.setFrequency(sanitizeFrequency(Number(tune), this.freerange));
        return ok;
      }
      case "listen":
        this.listening = !this.listening;
        return true;
      case "broadcast":
        this.broadcasting = !this.broadcasting;
        return true;
      case "channel": {
        const channel = String(params.channel);
        if (!(channel in this.channels)) return false;
        if (this.channels[channel] & FREQ_LISTENING) this.channels[channel] &= ~FREQ_LISTENING;
        else this.channels[channel] |= FREQ_LISTENING;
        return true;
      }
      case "command":
        this.useCommand = !this.useCommand;
        return true;
      case "subspace":
        if (!this.subspaceSwitchable) return false;
        this.subspaceTransmission = !this.subspaceTransmission;
        if (!this.subspaceTransmission) this.channels = {};
        else this.recalculateChannels();
        return true;
    }
    return false;
  }

  /** talk_into() */
  override talkInto(M: Atom, message: string, channel: string | number | null = null, spans: string[] | null = null, language: string | null = null): number {
    spans ??= M instanceof Movable && M.speechSpan ? [M.speechSpan] : [];
    language ??= M instanceof Movable ? M.defaultLanguage() : null;
    this.talkIntoImpl(M, message, channel, [...spans], language);
    return ITALICS | REDUCE_RANGE;
  }

  private talkIntoImpl(M: Atom, message: string, channel: string | number | null, spans: string[], language: string | null) {
    // the device has to be on
    if (!this.on) return;
    if (!M || !message) return;
    // Permacell and otherwise tampered-with radios
    if (this.wires?.isCut(WIRE_TX)) return;
    if (M instanceof Movable && !M.isVocal()) return;
    if (this.useCommand && !spans.includes(SPAN_COMMAND)) spans.push(SPAN_COMMAND);

    // From the channel, determine the frequency
    let freq: number | undefined;
    const names = Object.keys(this.channels);
    if (channel && names.length > 0) {
      // A frequency passed as the channel (the labor console, brig timers, requests consoles) indexes the list by
      // position, out of bounds
      if (typeof channel === "number") return;
      if (channel === MODE_DEPARTMENT) channel = names[0];
      // Not in the original: a frontier crew's :c, :s and :e are channels of its own
      else if (isFrontier() && !(channel in this.channels)) channel = names.find((n) => CHANNEL_TOKENS[n] === CHANNEL_TOKENS[channel as string]) ?? channel;
      freq = this.secureRadioConnections[channel];
      // if the channel is turned off, don't broadcast
      if (!this.channels[channel]) return;
    } else {
      freq = this.frequency;
      channel = null;
    }

    // Nearby active jammers prevent the message from transmitting
    const position = this.getTurf();
    for (const jammer of activeJammers) {
      const jammerTurf = jammer.getTurf();
      if (position && jammerTurf && position.z === jammerTurf.z && distance(position, jammerTurf) <= jammer.range) return;
    }

    // Determine the identity information which will be attached to the signal
    const speaker = world.spawn<VirtualSpeaker>("/atom/movable/virtualspeaker", null);
    speaker.setUp(M, this);
    const signal = new VocalSignal(this, freq ?? 0, speaker, language, message, spans);

    // Independent radios, on the CentCom frequency, reach all independent radios
    if (this.independent && (freq === FREQ_CENTCOM || freq === FREQ_CTF_RED || freq === FREQ_CTF_BLUE)) {
      signal.data.compression = 0;
      signal.transmissionMethod = Transmission.Superspace;
      // reaches all Z-levels
      signal.levels = [0];
      signal.broadcast();
      return;
    }

    // Not in the original: on the frontier there is no telecommunications to go through. Ships and Candlewick relay for
    // each other, so a radio reaches everyone in the system tuned to it. The old station's departments still go by its
    // own machines, for as long as those run
    if (isFrontier() && !(position && isStationLevel(position.z) && STATION_CHANNELS.has(freq ?? 0))) {
      signal.data.compression = 0;
      signal.transmissionMethod = Transmission.Subspace;
      signal.levels = [0];
      if (!airwaves.open(this, signal, M)) return void speaker.qdel();
      signal.carry = (radios) => airwaves.carry(this, signal, radios);
      signal.broadcast();
      return;
    }

    // All radios make an attempt to use the subspace system first
    signal.sendToReceivers();
    // If the radio is subspace-only, that's all it can do
    if (this.subspaceTransmission) return;
    // Non-subspace radios check in a couple of seconds, and if the signal was never received, send a mundane broadcast
    this.addTimer(() => this.backupTransmission(signal), 20);
  }

  /** backup_transmission() */
  private backupTransmission(signal: VocalSignal) {
    const T = this.getTurf();
    if (signal.data.done && T && signal.levels.includes(T.z)) return;
    // The signal was never processed: send a mundane broadcast
    signal.data.compression = 0;
    signal.transmissionMethod = Transmission.Radio;
    signal.levels = [T?.z ?? 0];
    signal.broadcast();
  }

  /** Hear(): with the microphone on, speech close enough goes out over the radio */
  hear(speaker: Atom, language: string | null, rawMessage: string, radioFreq: number, spans: string[], messageMode: string | null) {
    if (radioFreq || !this.broadcasting || distance(this, speaker) > this.canhearRange) return;
    if (messageMode === MODE_WHISPER || messageMode === MODE_WHISPER_CRIT) {
      // radios don't pick up whispers very well
      rawMessage = stars(rawMessage);
    } else if (messageMode === MODE_L_HAND || messageMode === MODE_R_HAND) {
      // try to avoid being heard double
      if (this.loc === speaker && speaker instanceof Mob) {
        // left hands are odd slots
        const idx = speaker.held.indexOf(this) + 1;
        if (idx && idx % 2 === (messageMode === MODE_L_HAND ? 1 : 0)) return;
      }
    }
    this.talkInto(speaker, rawMessage, null, spans, language);
  }

  /** can_receive(): whether this radio hears a frequency on those levels (0 for all of them) */
  canReceive(freq: number, level: readonly number[]): boolean {
    // deny checks
    if (!this.on || !this.listening || this.wires?.isCut(WIRE_RX)) return false;
    if (freq === FREQ_SYNDICATE && !this.syndie) return false;
    // hard-ignores the z-level check
    if (freq === FREQ_CENTCOM) return this.independent;
    if (!level.includes(0)) {
      const position = this.getTurf();
      if (!position || !level.includes(position.z)) return false;
    }
    // allow checks: are we listening on that frequency?
    if (freq === this.frequency) return true;
    for (const chName of Object.keys(this.channels)) {
      if (this.channels[chName] & FREQ_LISTENING) {
        if (RADIO_CHANNELS[chName] === freq || this.syndie) return true;
      }
    }
    return false;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.frequency && user.adjacent(this)) l.push(`<span class='notice'>It is set to broadcast over the ${this.frequency / 10} frequency.</span>`);
    if (this.unscrewed) l.push("<span class='notice'>It can be attached and modified.</span>");
    else l.push("<span class='notice'>It cannot be modified or attached.</span>");
    return l;
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    addFingerprint(this, user);
    if (W.toolBehaviour === "screwdriver") {
      this.unscrewed = !this.unscrewed;
      if (this.unscrewed) user.toChat("<span class='notice'>The radio can now be attached and modified!</span>");
      else user.toChat("<span class='notice'>The radio can no longer be modified or attached!</span>");
      return true;
    }
    return super.attackBy(W, user, params);
  }

  /** emp_act(): it overloads, and comes back on twenty seconds after the last EMP */
  override empAct(severity: number) {
    super.empAct(severity);
    // There's been an EMP; better count it
    this.emped++;
    // Remember which EMP this was
    const curremp = this.emped;
    // if the radio is turned on and on someone's person they notice
    if (this.listening && this.loc instanceof Mob) this.loc.toChat(`<span class='warning'>${theCap(this)} overloads.</span>`);
    this.broadcasting = false;
    this.listening = false;
    for (const chName of Object.keys(this.channels)) this.channels[chName] = 0;
    this.on = false;
    this.addTimer(() => this.endEmpEffect(curremp), 200);
  }

  /** end_emp_effect() */
  protected endEmpEffect(curremp: number): boolean {
    // Don't fix it if it's been EMP'd again
    if (this.emped !== curremp) return false;
    this.emped = 0;
    this.on = true;
    return true;
  }
}

/** \The [src]: "The radio", or a proper name as it is */
function theCap(A: Atom) {
  return /^[A-Z]/.test(A.name) || /^the /.test(A.name) ? e(A.name.charAt(0).toUpperCase() + A.name.slice(1)) : `The ${e(A.name)}`;
}

/** /obj/item/radio/borg: the cyborg's radio, which can leave subspace */
export class BorgRadio extends Radio {
  override type = "/obj/item/radio/borg";
  override subspaceSwitchable = true;

  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/radio/borg/syndicate")) this.setFrequency(FREQ_SYNDICATE);
  }

  override attackBy(W: Item, user: Mob, _params?: Record<string, unknown>) {
    if (W.toolBehaviour === "screwdriver") {
      if (this.keyslot instanceof EncryptionKey) {
        for (const chName of Object.keys(this.channels)) {
          removeRadio(this, RADIO_CHANNELS[chName]);
          this.secureRadioConnections[chName] = undefined;
        }
        const T = user.getTurf();
        if (T) {
          this.keyslot.forceMove(T);
          this.keyslot = null;
        }
        this.recalculateChannels();
        user.toChat("<span class='notice'>You pop out the encryption key in the radio.</span>");
      } else user.toChat("<span class='warning'>This radio doesn't have any encryption keys!</span>");
    } else if (W instanceof EncryptionKey) {
      if (this.keyslot instanceof EncryptionKey) {
        user.toChat("<span class='warning'>The radio can't hold another key!</span>");
        return true;
      }
      if (!user.transferItemTo(W, this)) return true;
      this.keyslot = W;
      this.recalculateChannels();
    }
    return true;
  }
}

/** /obj/item/radio/headset: subspace only, heard by the wearer, with two key slots */
export class Headset extends Radio {
  override type = "/obj/item/radio/headset";
  override subspaceTransmission = true;
  /** can't hear headsets from very far away */
  override canhearRange = 0;
  keyslot2: EncryptionKey | string | null = null;

  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/radio/headset/syndicate")) this.makeSyndie();
    else if (this.isType("/obj/item/radio/headset/binary")) {
      if (this.keyslot instanceof Item) this.keyslot.qdel();
      this.keyslot = world.spawn<EncryptionKey>("/obj/item/encryptionkey/binary", null);
    }
    this.recalculateChannels();
  }

  override destroy() {
    if (this.keyslot2 instanceof Item) this.keyslot2.qdel();
    this.keyslot2 = null;
    super.destroy();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.loc === user) {
      // construction of frequency description
      const availChans = [`Use ${RADIO_KEY_COMMON} for the currently tuned frequency`];
      if (this.translateBinary) availChans.push(`use ${MODE_TOKEN_BINARY} for binary`);
      const names = Object.keys(this.channels);
      names.forEach((name, i) => {
        if (i === 0) availChans.push(`use ${MODE_TOKEN_DEPARTMENT} or ${CHANNEL_TOKENS[name]} for ${name.toLowerCase()}`);
        else availChans.push(`use ${CHANNEL_TOKENS[name]} for ${name.toLowerCase()}`);
      });
      l.push(`<span class='notice'>A small screen on the headset displays the following available frequencies:\n${englishList(availChans)}.</span>`);
      if (this.command) l.push("<span class='info'>Alt-click to toggle the high-volume mode.</span>");
    } else l.push("<span class='notice'>A small screen on the headset flashes, it's too small to read without holding or wearing the headset.</span>");
    return l;
  }

  override talkInto(M: Atom, message: string, channel: string | number | null = null, spans: string[] | null = null, language: string | null = null): number {
    if (!this.listening) return ITALICS | REDUCE_RANGE;
    return super.talkInto(M, message, channel, spans, language);
  }

  /** can_receive(): only in a human's ears, or the AI's own */
  override canReceive(freq: number, level: readonly number[], aiUser = false): boolean {
    const H = this.loc;
    if (H?.isType("/mob/living/carbon/human")) {
      if ((H as Mob & { slots: { ears: Item | null } }).slots.ears === this) return super.canReceive(freq, level);
    } else if (aiUser) return super.canReceive(freq, level);
    return false;
  }

  override uiData(user: Mob) {
    return { ...super.uiData(user), headset: true };
  }

  override attackBy(W: Item, user: Mob, _params?: Record<string, unknown>) {
    if (W.toolBehaviour === "screwdriver") {
      if (this.keyslot instanceof EncryptionKey || this.keyslot2 instanceof EncryptionKey) {
        for (const chName of Object.keys(this.channels)) {
          removeRadio(this, RADIO_CHANNELS[chName]);
          this.secureRadioConnections[chName] = undefined;
        }
        const T = user.getTurf();
        if (T) {
          if (this.keyslot instanceof EncryptionKey) {
            this.keyslot.forceMove(T);
            this.keyslot = null;
          }
          if (this.keyslot2 instanceof EncryptionKey) {
            this.keyslot2.forceMove(T);
            this.keyslot2 = null;
          }
        }
        this.recalculateChannels();
        user.toChat("<span class='notice'>You pop out the encryption keys in the headset.</span>");
      } else user.toChat("<span class='warning'>This headset doesn't have any unique encryption keys!  How useless...</span>");
      return true;
    }
    if (W instanceof EncryptionKey) {
      if (this.keyslot instanceof EncryptionKey && this.keyslot2 instanceof EncryptionKey) {
        user.toChat("<span class='warning'>The headset can't hold another key!</span>");
        return true;
      }
      if (!(this.keyslot instanceof EncryptionKey)) {
        if (!user.transferItemTo(W, this)) return true;
        this.keyslot = W;
      } else {
        if (!user.transferItemTo(W, this)) return true;
        this.keyslot2 = W;
      }
      this.recalculateChannels();
      return true;
    }
    return super.attackBy(W, user, _params);
  }

  override recalculateChannels() {
    super.recalculateChannels();
    const key2 = this.keyslot2;
    if (key2 instanceof EncryptionKey) {
      for (const chName of Object.keys(key2.channels)) if (!(chName in this.channels)) this.channels[chName] = key2.channels[chName];
      if (key2.translateBinary) this.translateBinary = true;
      if (key2.syndie) this.syndie = true;
      if (key2.independent) this.independent = true;
    }
    for (const chName of Object.keys(this.channels)) this.secureRadioConnections[chName] = addRadio(this, RADIO_CHANNELS[chName]);
  }

  /** AltClick(): command headsets toggle high-volume mode */
  override altClick(user: Mob) {
    if (!user.isType("/mob/living") || !user.adjacent(this) || user.incapacitated()) return false;
    if (this.command) {
      this.useCommand = !this.useCommand;
      user.toChat(`<span class='notice'>You toggle high-volume mode ${this.useCommand ? "on" : "off"}.</span>`);
    }
    return true;
  }
}

/** /obj/item/radio/headset/silicon: the AI's and pAI's built-in transceivers, heard wherever they are */
export class SiliconHeadset extends Headset {
  override type = "/obj/item/radio/headset/silicon";
  override canReceive(freq: number, level: readonly number[]) {
    return super.canReceive(freq, level, true);
  }
}

/** /obj/item/radio/intercom: on the wall, powered by its area */
export class Intercom extends Radio {
  override type = "/obj/item/radio/intercom";
  override anchored = true;
  override canhearRange = 2;
  number = 0;
  anyai = 1;
  ai: Mob[] = [];
  /** used to delay the powercheck */
  private lastTick = 0;
  unfastened = false;
  building = false;

  override initialize() {
    super.initialize();
    // add_blood_DNA() returns FALSE: intercoms never take blood
    makeBloodProof(this);
    SSobj.processing.add(this);
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (!this.unfastened) l.push("<span class='notice'>It's <b>screwed</b> and secured to the wall.</span>");
    else l.push("<span class='notice'>It's <i>unscrewed</i> from the wall, and can be <b>detached</b>.</span>");
    return l;
  }

  override async attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I.toolBehaviour === "screwdriver") {
      if (this.isType("/obj/item/radio/intercom/ratvar")) {
        // no unfastening!
        const servant = (user as Mob & { isServantOfRatvar?(): boolean }).isServantOfRatvar?.() ?? false;
        user.toChat(`<span class='warning'>${e(this.name)} is fastened to the wall with ${servant ? "replicant alloy" : "some material you've never seen"}, and can't be removed.</span>`);
        return true;
      }
      if (this.unfastened) {
        user.visibleMessage(`<span class='notice'>${e(user.name)} starts tightening ${e(this.name)}'s screws...</span>`, `<span class='notice'>You start screwing in ${e(this.name)}...</span>`);
        if (await I.useTool(this, user, 30, 50)) {
          user.visibleMessage(`<span class='notice'>${e(user.name)} tightens ${e(this.name)}'s screws!</span>`, `<span class='notice'>You tighten ${e(this.name)}'s screws.</span>`);
          this.unfastened = false;
        }
      } else {
        user.visibleMessage(`<span class='notice'>${e(user.name)} starts loosening ${e(this.name)}'s screws...</span>`, `<span class='notice'>You start unscrewing ${e(this.name)}...</span>`);
        if (await I.useTool(this, user, 40, 50)) {
          user.visibleMessage(`<span class='notice'>${e(user.name)} loosens ${e(this.name)}'s screws!</span>`, `<span class='notice'>You unscrew ${e(this.name)}, loosening it from the wall.</span>`);
          this.unfastened = true;
        }
      }
      return true;
    }
    if (I.toolBehaviour === "wrench") {
      if (!this.unfastened) {
        user.toChat(`<span class='warning'>You need to unscrew ${e(this.name)} from the wall first!</span>`);
        return true;
      }
      user.visibleMessage(`<span class='notice'>${e(user.name)} starts unsecuring ${e(this.name)}...</span>`, `<span class='notice'>You start unsecuring ${e(this.name)}...</span>`);
      I.playToolSound(this);
      if (await I.useTool(this, user, 80)) {
        user.visibleMessage(`<span class='notice'>${e(user.name)} unsecures ${e(this.name)}!</span>`, `<span class='notice'>You detach ${e(this.name)} from the wall.</span>`);
        this.playSound("sound/items/deconstruct.ogg", 50, true);
        world.spawn("/obj/item/wallframe/intercom", this.getTurf());
        this.qdel();
      }
      return true;
    }
    return super.attackBy(I, user, params);
  }

  override attackAI(user: Mob) {
    this.interact(user);
    return true;
  }

  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    this.interact(user);
    return true;
  }

  /** interact(): the window in GLOB.default_state */
  override interact(user: Mob) {
    super.interact(user);
    openUI(user, this);
  }

  /** GLOB.default_state: next to it, or a silicon */
  override uiCanUse(user: Mob) {
    return user.adjacent(this) || user.isType("/mob/living/silicon");
  }

  /** can_receive(): every channel's frequency, by its level */
  override canReceive(freq: number, level: readonly number[]) {
    if (!this.on) return false;
    if (this.wires?.isCut(WIRE_RX)) return false;
    if (!level.includes(0)) {
      const position = this.getTurf();
      if (!position || !level.includes(position.z)) return false;
    }
    if (!this.listening) return false;
    // Prevents broadcast of messages over devices lacking the encryption
    if (freq === FREQ_SYNDICATE && !this.syndie) return false;
    return true;
  }

  /** Hear(): heard twice over, unless it was spoken into the intercom */
  override hear(speaker: Atom, language: string | null, rawMessage: string, radioFreq: number, spans: string[], messageMode: string | null) {
    super.hear(speaker, language, rawMessage, radioFreq, spans, messageMode);
    // Avoid hearing the same thing twice
    if (messageMode === MODE_INTERCOM) return;
    if (!this.anyai && !this.ai.includes(speaker as Mob)) return;
    super.hear(speaker, language, rawMessage, radioFreq, spans, messageMode);
  }

  /** process(): on while its area has equipment power, checked every three seconds */
  process() {
    if (this.isType("/obj/item/radio/intercom/ratvar")) {
      const mode = SSticker.mode;
      if (!mode || !isSubtype(mode.type, "/datum/game_mode/clockwork_cult")) {
        this.invisibility = 60;
        this.alpha = 125;
        this.emped = 1;
      } else {
        this.invisibility = initial<number>(this.type, "invisibility") ?? 0;
        this.alpha = initial<number>(this.type, "alpha") ?? 255;
        this.emped = 0;
      }
    }
    const timeofday = Date.now() / 100;
    if (timeofday - this.lastTick > 30 || timeofday - this.lastTick < 0) {
      this.lastTick = timeofday;
      const A = this.getTurf()?.area;
      if (!A || this.emped) this.on = false;
      // set "on" to the power status
      else this.on = A.powered(POWER_EQUIP);
      if (!this.on) this.iconState = "intercom-p";
      else this.iconState = initial<string>(this.type, "iconState") ?? "intercom";
    }
    return undefined;
  }

  override endEmpEffect(curremp: number) {
    if (!super.endEmpEffect(curremp)) return false;
    this.on = false;
    return true;
  }
}

/** /obj/item/jammer (traitordevices.dm): radios near it can't transmit */
export class Jammer extends Item {
  override type = "/obj/item/jammer";
  active = false;
  range = 12;
  override attackSelf(user: Mob) {
    user.toChat(`<span class='notice'>You ${this.active ? "deactivate" : "activate"} ${e(this.name)}.</span>`);
    this.active = !this.active;
    if (this.active) activeJammers.add(this);
    else activeJammers.delete(this);
    this.updateIcon();
  }
}

// Radios with their microphones on are HEAR_1: the speech of everyone in view reaches them
world.events.on("hear", (speaker: Atom, message: string, language: string, _kind: string, range: number, source: Atom, spans: string[] = [], mode: string | null = null) => {
  // A whisper is overheard a tile further, with letters missing
  const eavesdropRange = mode === MODE_WHISPER || mode === MODE_WHISPER_CRIT ? 1 : 0;
  for (const R of radios) {
    if (R.destroyed || !R.broadcasting) continue;
    if (!world.inView(source, R, range + eavesdropRange)) continue;
    const heard = eavesdropRange && distance(source, R) > range ? stars(message) : message;
    R.hear(speaker, language || null, heard, 0, spans, mode);
  }
});

registerType("/obj/item/encryptionkey", EncryptionKey);
registerType("/obj/item/radio", Radio);
registerType("/obj/item/radio/borg", BorgRadio);
registerType("/obj/item/radio/headset", Headset);
registerType("/obj/item/radio/headset/silicon", SiliconHeadset);
registerType("/obj/item/radio/intercom", Intercom);
registerType("/obj/item/jammer", Jammer);
