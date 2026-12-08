// Radios! Headsets, intercoms, station bounced radios. Ported from modules/telecomms + game/objects/items/devices/radio.
// Headsets and intercoms route through the real telecomms chain (machinery/telecomms.ts): smash tcomms and the
// station goes quiet, skip the processors and it all comes out garbled
import { Item, type ItemAttachment } from "../engine/item";
import type { Mob } from "../engine/mob";
import type { Atom } from "../engine/atom";
import { escapeHtml } from "../engine/atom";
import { resolvedVars } from "../engine/typetree";
import { registerType, create } from "../engine/registry";
import { world } from "../engine/world";
import { typeExists } from "../engine/typetree";
import { Human } from "./mobs/human";
import { Observer, followLink } from "./mobs/observer";
import { Machinery, BROKEN, NOPOWER } from "./machinery/machinery";
import { log, LogCategory } from "../log";
import type { UIHost } from "./ui";
import { LANGUAGES, scramble, languageIcon } from "./languages";
import { openUI } from "./ui";
import { ChatType } from "@vmstation/shared";
import { markHeardSpeech } from "./hearing";
import { transmit, hasTelecomms, gibberish } from "./machinery/telecomms";
import { SSblackbox } from "./blackbox";

export const FREQS: Record<string, number> = {
  Common: 1459, Science: 1351, Command: 1353, Medical: 1355, Engineering: 1357, Security: 1359,
  CentCom: 1337, Syndicate: 1213, Supply: 1347, Service: 1349, "AI Private": 1447,
};
const FREQ_NAMES: Record<number, string> = Object.fromEntries(Object.entries(FREQS).map(([k, v]) => [v, k]));
/** Css class per channel, the colours from the original goonchat css */
const CHANNEL_CLASS: Record<string, string> = {
  Common: "radio", Science: "sciradio", Command: "comradio", Medical: "medradio", Engineering: "engradio", Security: "secradio",
  CentCom: "centcomradio", Syndicate: "syndradio", Supply: "suppradio", Service: "servradio", "AI Private": "aiprivradio",
};

export class EncryptionKey extends Item {
  override type = "/obj/item/encryptionkey";
  channels: Record<string, number> = {};
  translateBinary = false;
  syndie = false;
  independent = false;
}

/** Something attached to a radio that wants to know when it's retuned (the uplink) */
export interface RadioAttachment extends ItemAttachment {
  /** COMSIG_RADIO_NEW_FREQUENCY */
  frequencyChanged?(frequency: number): void;
}

export class Radio extends Item implements UIHost {
  override type = "/obj/item/radio";
  frequency = 1459;
  /** Mic on: things said near it (canhearRange) get broadcast. Intercoms mostly */
  broadcasting = false;
  /** speaker on */
  listening = true;
  on = true;
  canhearRange = 3;
  /** Headsets & stuff with encryption keys */
  keyslot: EncryptionKey | string | null = null;
  keyslot2: EncryptionKey | string | null = null;
  /** channel name -> enabled */
  channels: Record<string, boolean> = {};
  subspaceTransmission = false;
  /** loud mode for command headsets (:h when your head of staff) */
  useCommand = false;
  freerange = false;
  syndie = false;
  /** freqlock: the frequency can't be changed */
  freqlock = false;
  /** command: the headset has a high-volume mode */
  command = false;

  override initialize() {
    super.initialize();
    this.command = !!resolvedVars(this.type).command;
    for (const k of ["keyslot", "keyslot2"] as const) {
      const v = this[k];
      if (typeof v === "string" && typeExists(v)) {
        const key = create<EncryptionKey>(v);
        world.register(key);
        key.forceMove(this);
        this[k] = key;
      }
    }
    this.recalcChannels();
    SSradioList.add(this);
  }

  override destroy() {
    SSradioList.delete(this);
    super.destroy();
  }

  recalcChannels() {
    this.channels = {};
    for (const k of [this.keyslot, this.keyslot2]) {
      if (!(k instanceof EncryptionKey)) continue;
      for (const ch of Object.keys(k.channels ?? {})) this.channels[ch] = true;
      if (k.syndie) this.syndie = true;
    }
  }

  /** Can this radio send/hear on a frequency right now */
  hasFrequency(freq: number) {
    if (freq === this.frequency) return true;
    const name = FREQ_NAMES[freq];
    return !!name && !!this.channels[name];
  }

  /** Who hears what comes out of this radio */
  listeners(): Mob[] {
    const holder = this.holder;
    if (holder) {
      // Headsets only go in your ear. Walkie talkies in your hand can be heard nearby
      if (this.isType("/obj/item/radio/headset")) return [holder];
    }
    const t = this.getTurf();
    if (!t) return [];
    return world.mobsInView(this, this.canhearRange);
  }

  override attackSelf(user: Mob) {
    openUI(user, this);
  }

  /**
   * talk_into(): over the radio's own frequency, or a channel it has ("department" for its first). A channel that's
   * switched off sends nothing
   */
  talkInto(M: Atom, message: string, channel: string | null, language: string): void {
    if (!this.on || !message) return;
    const names = Object.keys(this.channels);
    let freq = this.frequency;
    if (channel && names.length) {
      if (channel === "department") channel = names[0];
      if (!this.channels[channel]) return;
      freq = FREQS[channel];
    }
    broadcast(this, M, message, language, freq);
  }

  /** make_syndie(): turns a normal radio into a syndicate radio */
  makeSyndie(): void {
    if (this.keyslot instanceof Item) this.keyslot.qdel();
    this.keyslot = world.spawn<EncryptionKey>("/obj/item/encryptionkey/syndicate", this);
    this.syndie = true;
    this.recalcChannels();
  }

  /** set_frequency() */
  setFrequency(frequency: number): void {
    for (const attachment of this.attachments as RadioAttachment[]) attachment.frequencyChanged?.(frequency);
    this.frequency = frequency;
  }

  uiKind = "radio";
  uiSize: [number, number] = [320, 320];
  uiCanUse(user: Mob) {
    return user.holds(this) || user.adjacent(this);
  }
  uiData() {
    return this.radioData();
  }
  /** AltClick(): command headsets toggle high-volume mode */
  override altClick(user: Mob) {
    if (!this.isType("/obj/item/radio/headset") || !user.adjacent(this) && !user.holds(this) || user.incapacitated()) return false;
    if (this.command) {
      this.useCommand = !this.useCommand;
      user.toChat(`<span class='notice'>You toggle high-volume mode ${this.useCommand ? "on" : "off"}.</span>`);
    }
    return true;
  }
  radioData() {
    return {
      frequency: this.frequency,
      freqName: FREQ_NAMES[this.frequency] ?? null,
      broadcasting: this.broadcasting,
      listening: this.listening,
      channels: Object.entries(this.channels).map(([name, on]) => ({ name, on })),
      freerange: this.freerange,
      useCommand: this.useCommand,
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "frequency": {
        if (this.freqlock) return true;
        let f = Math.round(Number(params.value) || 1459);
        if (!this.freerange) f = Math.max(1441, Math.min(1489, f));
        if (f % 2 === 0) f += 1; // Byond radios only use odd frequencies
        this.setFrequency(f);
        return true;
      }
      case "broadcast": this.broadcasting = !this.broadcasting; return true;
      case "listen": this.listening = !this.listening; return true;
      case "channel": {
        const ch = String(params.channel);
        if (ch in this.channels) this.channels[ch] = !this.channels[ch];
        return true;
      }
      case "command": this.useCommand = !this.useCommand; return true;
    }
    return false;
  }

  override attackBy(item: Item, user: Mob) {
    if (item instanceof EncryptionKey && this.isType("/obj/item/radio/headset")) {
      const slot = !(this.keyslot instanceof EncryptionKey) ? "keyslot" : !(this.keyslot2 instanceof EncryptionKey) ? "keyslot2" : null;
      if (!slot) {
        user.toChat("<span class='warning'>The headset can't hold another key!</span>");
        return true;
      }
      if (!user.transferItemTo(item, this)) return true;
      this[slot] = item;
      this.recalcChannels();
      user.toChat(`<span class='notice'>You install ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }

  override screwdriverAct(user: Mob, tool: Item) {
    if (!this.isType("/obj/item/radio/headset")) return false;
    const keys = [this.keyslot, this.keyslot2].filter((k) => k instanceof EncryptionKey) as EncryptionKey[];
    if (!keys.length) {
      user.toChat("<span class='warning'>This headset doesn't have any unique encryption keys! How useless...</span>");
      return true;
    }
    for (const k of keys) k.forceMove(user.getTurf());
    this.keyslot = this.keyslot2 = null;
    this.recalcChannels();
    user.toChat("<span class='notice'>You pop out the encryption keys in the headset.</span>");
    return true;
  }
}

/** Intercoms on the wall. Hear nearby speech when the mic is on */
export class Intercom extends Radio {
  override type = "/obj/item/radio/intercom";
  override anchored = true;
  override canhearRange = 2;
  override listeners() {
    return world.mobsInView(this, this.canhearRange);
  }
  override attackHand(user: Mob) {
    this.attackSelf(user);
    return true;
  }
}

const SSradioList = new Set<Radio>();

/** Is telecomms up for common on this z? (events and other callers that just want a yes/no) */
export function telecommsOnline(z: number): boolean {
  if (z !== world.stationZ || !hasTelecomms()) return true;
  return transmit(z, FREQS.Common, { name: "", job: "", message: "" }).delivered;
}

/** Send a message out over a frequency from a radio */
export function broadcast(source: Radio, speaker: Atom, text: string, language: string, freq: number) {
  const z = source.z;
  const channel = FREQ_NAMES[freq] ?? `${(freq / 10).toFixed(1)}`;
  const subspace = source.subspaceTransmission || source.isType("/obj/item/radio/headset") || source.isType("/obj/item/radio/intercom");
  // Headsets and intercoms go through the telecomms network (machinery/telecomms.ts). Centcom and the syndies have their own
  let levels: Set<number> | null = null;
  let compression = 0;
  if (subspace && freq !== FREQS.CentCom && freq !== FREQS.Syndicate && hasTelecomms()) {
    const job = speaker instanceof Human ? speaker.getIdCard()?.assignment ?? "Unknown" : "Unknown";
    const r = transmit(z, freq, { name: speaker instanceof Human ? speaker.realName : speaker.name, job, message: text });
    if (!r.delivered) {
      // Tcomms is down. Your headset just hisses at you
      if ((speaker as Mob).toChat) (speaker as Mob).toChat("<span class='warning'>Your radio crackles with static.</span>");
      return;
    }
    levels = r.levels;
    compression = r.compression;
  }
  // No processors: the message comes out mangled, like the original compression
  if (compression > 0) text = gibberish(text, compression + 40);
  log(LogCategory.Radio, `[${channel}] ${(speaker as Mob).ckey ?? "?"}/${speaker.name}: ${text}`);
  const cls = CHANNEL_CLASS[channel] ?? "radio";
  const voice = speaker instanceof Human ? speaker.realName : speaker.name;
  const heard = new Set<Mob>();
  for (const r of SSradioList) {
    if (r.destroyed || !r.on || !r.listening || !r.hasFrequency(freq)) continue;
    if (freq === FREQS.Syndicate && !r.syndie) continue;
    // subspace: only where the broadcasters/relays reach. Otherwise the same z (centcom hears the station, its the "bluespace relay")
    if (levels) {
      if (!levels.has(r.z) && !(r.z === 1 && levels.has(world.stationZ))) continue;
    } else if (r.z !== z && !(r.z === 1 && z === world.stationZ) && !(freq === FREQS.CentCom)) continue;
    for (const m of r.listeners()) {
      if (heard.has(m)) continue;
      // Admins with radio chatter hidden hear none of it
      if (m.client?.isAdmin() && !m.client.prefs.listenRadio) continue;
      heard.add(m);
      let t = text;
      const understood = m.understands(language);
      if (!understood) t = scramble(text, language);
      const langIcon = languageIcon(language, m);
      const loud = source.useCommand ? " style='font-size:1.25em; font-weight:bold'" : "";
      m.hearMessage(`<span class='${cls}'${loud}><span class='name'>[${escapeHtml(channel)}] ${escapeHtml(voice)}</span> ${langIcon}<span class='message'>says, "${understood ? markHeardSpeech(m, escapeHtml(t)) : escapeHtml(t)}"</span></span>`, ChatType.Radio, null);
      // Mimics (parrots) get the words themselves
      (m as Mob & { heardRadio?(speaker: Atom, text: string): void }).heardRadio?.(speaker, t);
    }
  }
  // Ghosts with ghost radio hear all of it, its one of the best parts of being dead
  for (const p of world.players) {
    const m = p.mob;
    if (!(m instanceof Observer) || heard.has(m) || p.prefs.ghostRadio === false) continue;
    heard.add(m);
    m.toChat(`${followLink(speaker)} <span class='${cls}'><span class='name'>[${escapeHtml(channel)}] ${escapeHtml(voice)}</span> <span class='message'>says, "${escapeHtml(text)}"</span></span>`, ChatType.Radio);
  }
  // Recorded for research and feedback on the use of the department channels
  if (heard.size) SSblackbox.logBroadcast(freq);
}

/** Humans: route ";" and ":e" etc through their headset (or a radio in hand, or the intercom next to them) */
export function talkIntoRadio(h: Human, text: string, key: string, language: string): boolean {
  const ears = h.slots.ears instanceof Radio ? (h.slots.ears as Radio) : null;
  const handRadio = [h.getActiveHeld(), h.getInactiveHeld()].find((i) => i instanceof Radio) as Radio | undefined;
  if (key === "intercom") {
    const ic = [...world.inRange(h, 1)].find((a) => a instanceof Radio && a.isType("/obj/item/radio/intercom")) as Radio | undefined;
    if (!ic) return false;
    broadcast(ic, h, text, language, ic.frequency);
    return true;
  }
  const radio = ears ?? handRadio;
  if (!radio || !radio.on) return false;
  if (key === "Common" || key === "right ear" || key === "left ear") {
    broadcast(radio, h, text, language, radio.frequency);
    return true;
  }
  let channel = key;
  if (key === "department") channel = Object.keys(radio.channels)[0] ?? "";
  if (!channel || !radio.channels[channel]) return false;
  broadcast(radio, h, text, language, FREQS[channel] ?? radio.frequency);
  return true;
}

/** Stuff said near an intercom/radio with its mic on gets broadcast */
world.events.on("hear", (speaker: Atom, text: string, language: string, mode: string) => {
  if (mode === "whisper") return;
  for (const r of SSradioList) {
    if (!r.broadcasting || !r.on || r.destroyed) continue;
    if (r.holder === speaker) continue; // You already talked into it with a prefix
    const t = r.getTurf();
    const st = speaker.getTurf();
    if (!t || !st || t.z !== st.z || Math.max(Math.abs(t.x - st.x), Math.abs(t.y - st.y)) > 1) continue;
    broadcast(r, speaker, text, language, r.frequency);
  }
});

registerType("/obj/item/encryptionkey", EncryptionKey);
registerType("/obj/item/radio", Radio);
registerType("/obj/item/radio/intercom", Intercom);
