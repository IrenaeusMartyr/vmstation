// radios! headsets, intercoms, station bounced radios. ported from modules/telecomms + game/objects/items/devices/radio.
// the og routed everything thru a whole telecomms machine chain. here: if the station's telecomms
// machines are up and powered, radio works. smash tcomms and the station goes quiet. same outcome
import { Item } from "../engine/item";
import type { Mob } from "../engine/mob";
import type { Atom } from "../engine/atom";
import { escapeHtml } from "../engine/atom";
import { registerType, create } from "../engine/registry";
import { world } from "../engine/world";
import { typeExists } from "../engine/typetree";
import { Human } from "./mobs/human";
import { Observer } from "./mobs/observer";
import { Machinery, BROKEN, NOPOWER } from "./machinery/machinery";
import { log, LogCategory } from "../log";
import type { UIHost } from "./ui";
import { LANGUAGES, scramble } from "./languages";
import { prob } from "./util";
import { openUI } from "./ui";
import { ChatType } from "@vmstation/shared";

export const FREQS: Record<string, number> = {
  Common: 1459, Science: 1351, Command: 1353, Medical: 1355, Engineering: 1357, Security: 1359,
  CentCom: 1337, Syndicate: 1213, Supply: 1347, Service: 1349, "AI Private": 1447,
};
const FREQ_NAMES: Record<number, string> = Object.fromEntries(Object.entries(FREQS).map(([k, v]) => [v, k]));
/** css class per channel, the colours from the og goonchat css */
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

export class Radio extends Item implements UIHost {
  override type = "/obj/item/radio";
  frequency = 1459;
  /** mic on: things said near it (canhearRange) get broadcast. intercoms mostly */
  broadcasting = false;
  /** speaker on */
  listening = true;
  on = true;
  canhearRange = 3;
  /** headsets & stuff with encryption keys */
  keyslot: EncryptionKey | string | null = null;
  keyslot2: EncryptionKey | string | null = null;
  /** channel name -> enabled */
  channels: Record<string, boolean> = {};
  subspaceTransmission = false;
  /** loud mode for command headsets (:h when ur head of staff) */
  useCommand = false;
  freerange = false;
  syndie = false;

  override initialize() {
    super.initialize();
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

  /** can this radio send/hear on a frequency right now */
  hasFrequency(freq: number) {
    if (freq === this.frequency) return true;
    const name = FREQ_NAMES[freq];
    return !!name && !!this.channels[name];
  }

  /** who hears what comes out of this radio */
  listeners(): Mob[] {
    const holder = this.holder;
    if (holder) {
      // headsets only go in ur ear. walkie talkies in ur hand can be heard nearby
      if (this.isType("/obj/item/radio/headset")) return [holder];
    }
    const t = this.getTurf();
    if (!t) return [];
    return world.mobsInView(this, this.canhearRange);
  }

  override attackSelf(user: Mob) {
    openUI(user, this);
  }

  uiKind = "radio";
  uiSize: [number, number] = [320, 320];
  uiCanUse(user: Mob) {
    return user.holds(this) || user.adjacent(this);
  }
  uiData() {
    return this.radioData();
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
        let f = Math.round(Number(params.value) || 1459);
        if (!this.freerange) f = Math.max(1441, Math.min(1489, f));
        if (f % 2 === 0) f += 1; // byond radios only use odd frequencies lol
        this.frequency = f;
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

  screwdriverAct(user: Mob, tool: Item) {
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

/** intercoms on the wall. hear nearby speech when the mic is on */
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

/** is telecomms up? any working tcomms machine on the station z (or no tcomms on the map at all) */
export function telecommsOnline(z: number): boolean {
  let any = false;
  for (const a of world.atoms.values()) {
    if (!a.isType("/obj/machinery/telecomms")) continue;
    if (a.z !== world.stationZ) continue;
    any = true;
    const m = a as Machinery;
    if (!(m.stat & (BROKEN | NOPOWER)) && !(a as any).emped) return true;
  }
  // centcom and maps without tcomms always work
  return !any || z !== world.stationZ;
}

let tcommsCache = { time: 0, ok: true };
function tcommsCached(z: number) {
  if (Date.now() - tcommsCache.time > 5000) tcommsCache = { time: Date.now(), ok: telecommsOnline(world.stationZ) };
  return z === world.stationZ ? tcommsCache.ok : true;
}

/** send a message out over a frequency from a radio */
export function broadcast(source: Radio, speaker: Atom, text: string, language: string, freq: number) {
  const z = source.z;
  const channel = FREQ_NAMES[freq] ?? `${(freq / 10).toFixed(1)}`;
  const subspace = source.subspaceTransmission || source.isType("/obj/item/radio/headset") || source.isType("/obj/item/radio/intercom");
  if (subspace && !tcommsCached(z) && freq !== FREQS.CentCom && freq !== FREQS.Syndicate) {
    // tcomms is down. ur headset just hisses at u
    if ((speaker as Mob).toChat) (speaker as Mob).toChat("<span class='warning'>Your radio crackles with static.</span>");
    return;
  }
  log(LogCategory.Radio, `[${channel}] ${(speaker as Mob).ckey ?? "?"}/${speaker.name}: ${text}`);
  const cls = CHANNEL_CLASS[channel] ?? "radio";
  const voice = speaker instanceof Human ? speaker.realName : speaker.name;
  const heard = new Set<Mob>();
  for (const r of SSradioList) {
    if (r.destroyed || !r.on || !r.listening || !r.hasFrequency(freq)) continue;
    if (freq === FREQS.Syndicate && !r.syndie) continue;
    // radios only reach the same z (centcom can hear the station tho, its the "bluespace relay")
    if (r.z !== z && !(r.z === 1 && z === world.stationZ) && !(freq === FREQS.CentCom)) continue;
    for (const m of r.listeners()) {
      if (heard.has(m)) continue;
      heard.add(m);
      let t = text;
      if (!m.understands(language) && !m.languages.includes("*")) t = scramble(text, language);
      const langIcon = language !== "galactic_common" && LANGUAGES[language] ? `[${escapeHtml(LANGUAGES[language].icon)}] ` : "";
      const loud = source.useCommand ? " style='font-size:1.25em; font-weight:bold'" : "";
      m.hearMessage(`<span class='${cls}'${loud}><span class='name'>[${escapeHtml(channel)}] ${escapeHtml(voice)}</span> ${langIcon}<span class='message'>says, "${escapeHtml(t)}"</span></span>`, ChatType.Radio, null);
    }
  }
  // ghosts hear all radio, its one of the best parts of being dead
  for (const p of world.players) {
    const m = p.mob;
    if (m instanceof Observer && !heard.has(m)) m.hearMessage(`<span class='${cls}'><span class='name'>[${escapeHtml(channel)}] ${escapeHtml(voice)}</span> <span class='message'>says, "${escapeHtml(text)}"</span></span>`, ChatType.Radio, null);
  }
}

/** humans: route ";" and ":e" etc thru their headset (or a radio in hand, or the intercom next to them) */
export function talkIntoRadio(h: Human, text: string, key: string, language: string): boolean {
  // a headset, or failing that something built in (the antenna mutation)
  const ears = h.slots.ears instanceof Radio ? (h.slots.ears as Radio) : (h.contents.find((c) => c instanceof Radio && (c as Radio & { internal?: boolean }).internal) as Radio | undefined) ?? null;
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

/** stuff said near an intercom/radio with its mic on gets broadcast */
world.events.on("hear", (speaker: Atom, text: string, language: string, mode: string) => {
  if (mode === "whisper") return;
  for (const r of SSradioList) {
    if (!r.broadcasting || !r.on || r.destroyed) continue;
    if (r.holder === speaker) continue; // u already talked into it with a prefix
    const t = r.getTurf();
    const st = speaker.getTurf();
    if (!t || !st || t.z !== st.z || Math.max(Math.abs(t.x - st.x), Math.abs(t.y - st.y)) > 1) continue;
    broadcast(r, speaker, text, language, r.frequency);
  }
});

registerType("/obj/item/encryptionkey", EncryptionKey);
registerType("/obj/item/radio", Radio);
registerType("/obj/item/radio/intercom", Intercom);
void prob;
