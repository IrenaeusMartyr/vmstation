// broadcasting.dm and the virtual speaker of say.dm: subspace signals as they pass from a radio through the
// telecomms machines, and the vocal transmission that reaches every radio that can receive it and everyone who can
// hear those radios
import { logMessage, LogType } from "./individual_log";
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import { Mob } from "../engine/mob";
import { Movable } from "../engine/movable";
import { registerType } from "../engine/registry";
import { log, LogCategory } from "../log";
import { SSblackbox } from "./blackbox";
import { Transmission, FREQ_SYNDICATE, REVERSE_RADIO_CHANNELS, getRadioName, radiosOn } from "./communications";
import { dataCore, findRecord } from "./datacore";
import { LANGUAGES } from "./languages";
import { areaCoord } from "./investigate";
import { Observer } from "./mobs/observer";
import { composeMessage, hear, MAX_BROADCAST_LEN } from "./speech";
import { gibberish, rand } from "./util";
import type { Radio } from "./radio";

/** What a signal carries: the original's data list, by its keys */
export interface SignalData {
  name?: string;
  job?: string;
  message?: string;
  compression?: number;
  language?: string;
  spans?: string[];
  /** signal.data["done"]: a broadcaster sent it out */
  done?: boolean;
  /** network lag in deciseconds */
  slow?: number;
  /** a message server hasn't passed it */
  reject?: boolean;
  [key: string]: unknown;
}

/** /datum/signal */
export class Signal {
  source: Atom | null = null;
  frequency = 0;
  transmissionMethod: Transmission;
  data: SignalData;
  constructor(data: SignalData | null = null, transmissionMethod = Transmission.Radio) {
    this.data = data ?? {};
    this.transmissionMethod = transmissionMethod;
  }
}

/** Anything in GLOB.telecomms_list a radio's signal can reach directly (receivers and all-in-ones) */
export interface SignalReceiver {
  isType(path: string): boolean;
  receiveSignal(signal: SubspaceSignal): void;
}

/** GLOB.telecomms_list, in the order the machines were made */
export const telecommsList: SignalReceiver[] = [];

/** /datum/signal/subspace */
export class SubspaceSignal extends Signal {
  serverType = "/obj/machinery/telecomms/server";
  original: SubspaceSignal | null = null;
  levels: number[] = [];

  constructor(data: SignalData | null = null) {
    super(data, Transmission.Subspace);
  }

  copy(): SubspaceSignal {
    const copy = new SubspaceSignal();
    copy.original = this;
    copy.source = this.source;
    copy.levels = this.levels;
    copy.frequency = this.frequency;
    copy.serverType = this.serverType;
    copy.transmissionMethod = this.transmissionMethod;
    copy.data = { ...this.data };
    return copy;
  }

  /** mark_done(): this signal and every one it was copied from */
  markDone() {
    for (let current: SubspaceSignal | null = this; current; current = current.original) current.data.done = true;
  }

  /** send_to_receivers(): every receiver, then every all-in-one mainframe */
  sendToReceivers() {
    for (const R of [...telecommsList]) if (R.isType("/obj/machinery/telecomms/receiver")) R.receiveSignal(this);
    for (const R of [...telecommsList]) if (R.isType("/obj/machinery/telecomms/allinone")) R.receiveSignal(this);
  }

  broadcast(): void {}
}

/** /atom/movable/virtualspeaker: who a radio message seems to come from, with their voice, verbs and job */
export class VirtualSpeaker extends Movable {
  override type = "/atom/movable/virtualspeaker";
  job: string | null = null;
  source: Atom | null = null;
  radio: Radio | null = null;
  verbSay = "says";
  verbAsk = "asks";
  verbExclaim = "exclaims";
  verbYell = "yells";

  /** Initialize(mapload, M, radio) */
  setUp(M: Atom, radio: Radio | null) {
    // The original assigns the radio argument to itself, so it's never kept
    void radio;
    this.source = M;
    if (M instanceof Movable) {
      this.name = M.getVoice();
      const V = M as Movable & Partial<Record<"verbSay" | "verbAsk" | "verbExclaim" | "verbYell", string>>;
      if (V.verbSay !== undefined) this.verbSay = V.verbSay;
      if (V.verbAsk !== undefined) this.verbAsk = V.verbAsk;
      if (V.verbExclaim !== undefined) this.verbExclaim = V.verbExclaim;
      if (V.verbYell !== undefined) this.verbYell = V.verbYell;
    }
    if (M.isType("/mob/living/carbon/human")) {
      // Humans go by the job on the crew manifest, so the AI knows it even without an ID
      const findjob = findRecord("name", this.name, dataCore.general);
      this.job = findjob ? String(findjob.fields.rank ?? "") : "Unknown";
    } else if (M.isType("/mob/living/carbon")) this.job = "No ID";
    else if (M.isType("/mob/living/silicon/ai")) this.job = "AI";
    else if (M.isType("/mob/living/silicon/robot")) this.job = `${(M as Atom & { designation?: string }).designation ?? ""} Cyborg`;
    else if (M.isType("/mob/living/silicon/pai")) this.job = "Personal AI";
    else if (M.isType("/obj")) this.job = "Machine";
    else this.job = "Unknown";
  }

  override getJob(): string | null {
    return this.job;
  }

  override getSource(): Atom | null {
    return this.source;
  }

  override getRadio(): Atom | null {
    return this.radio;
  }
}

/** Not in the original: some of the radios a message reaches, and what of it they get */
export interface Carried {
  radios: Radio[];
  message: string;
}

/** Vocal transmissions: despite the name, also mundane radio (intercoms and station bounced radios) or superspace (CentCom) */
export class VocalSignal extends SubspaceSignal {
  virt: VirtualSpeaker;
  language: string | null;
  /** On the frontier: what gets through, the clearest first (radio.ts's airwaves) */
  carry: ((radios: Radio[]) => Carried[]) | null = null;

  constructor(source: Atom, frequency: number, speaker: VirtualSpeaker, language: string | null, message?: string, spans?: string[]) {
    super();
    this.source = source;
    this.frequency = frequency;
    this.language = language;
    this.virt = speaker;
    this.data = {
      name: speaker.name,
      job: speaker.job ?? undefined,
      message,
      compression: rand(35, 65),
      language: language ? LANGUAGES[language]?.name : undefined,
      spans,
    };
    const T = source.getTurf();
    this.levels = [T?.z ?? 0];
  }

  override copy(): VocalSignal {
    const copy = new VocalSignal(this.source!, this.frequency, this.virt, this.language);
    copy.original = this;
    copy.data = { ...this.data };
    copy.levels = this.levels;
    return copy;
  }

  /** broadcast(): every radio that can take it, and everyone who can hear those radios, hears it */
  override broadcast(): void {
    let message = (this.data.message ?? "").slice(0, MAX_BROADCAST_LEN - 1);
    if (!message) return;
    const compression = this.data.compression ?? 0;
    if (compression > 0) message = gibberish(message, compression + 40);

    const radios: Radio[] = [];
    switch (this.transmissionMethod) {
      case Transmission.Subspace:
        // Reaches any radios on the levels
        for (const R of radiosOn<Radio>(this.frequency)) if (R.canReceive(this.frequency, this.levels)) radios.push(R);
        // Syndicate radios can hear all well-known radio channels
        if (REVERSE_RADIO_CHANNELS.has(this.frequency)) {
          for (const R of radiosOn<Radio>(FREQ_SYNDICATE)) if (R.canReceive(FREQ_SYNDICATE, [R.z]) && !radios.includes(R)) radios.push(R);
        }
        break;
      case Transmission.Radio:
        // Only radios not currently in subspace mode
        for (const R of radiosOn<Radio>(this.frequency)) if (!R.subspaceTransmission && R.canReceive(this.frequency, this.levels)) radios.push(R);
        break;
      case Transmission.Superspace:
        // Only radios which are independent
        for (const R of radiosOn<Radio>(this.frequency)) if (R.independent && R.canReceive(this.frequency, this.levels)) radios.push(R);
        break;
    }

    // From the list of radios, find all mobs who can hear those
    const parts = this.carry?.(radios) ?? [{ radios, message }];
    const heard = new Map<Mob, string>();
    for (const part of parts) for (const M of getMobsInRadioRanges(part.radios)) if (!heard.has(M)) heard.set(M, part.message);
    const receive = new Set(heard.keys());
    // Cut out admins with radio chatter disabled
    for (const R of [...receive]) if (R.client?.isAdmin() && !R.client.prefs.listenRadio) receive.delete(R);
    // Add observers who have ghost radio enabled
    for (const p of world.players) {
      const M = p.mob;
      if (M instanceof Observer && p.prefs.ghostRadio) receive.add(M);
    }

    // Render the message and have everybody hear it
    const spans = this.data.spans ?? [];
    const rendered = composeMessage(this.virt, this.virt, this.language, message, spans, null, this.frequency);
    for (const hearer of receive) hear(hearer, this.virt, this.language, heard.get(hearer) ?? message, spans, null, this.frequency);
    // HEAR_1 objects near the radios (tape recorders)
    world.events.emit("hearRadio", radios, rendered, this.virt, this.language, message, this.frequency, spans);

    // For research and feedback on the use of department radio channels
    if (receive.size) SSblackbox.logBroadcast(this.frequency);

    let spansPart = "";
    if (spans.length) {
      spansPart = "(spans:";
      for (const S of spans) spansPart = `${spansPart} ${S}`;
      spansPart = `${spansPart} ) `;
    }
    const logText = `[${getRadioName(this.frequency)}] ${spansPart}"${message}" (language: ${this.data.language ?? ""})`;
    const sourceMob = this.virt.source;
    if (sourceMob instanceof Mob) {
      log(LogCategory.Telecomms, `${sourceMob.userkey ?? "*no key*"}/${sourceMob.name} ${logText}`);
      logMessage(sourceMob, logText, LogType.Telecomms);
    }
    else log(LogCategory.Telecomms, `${sourceMob?.name ?? ""} ${logText} (${areaCoord(sourceMob?.getTurf())})`);

    // Make extra sure the virtualspeaker gets qdeleted
    const virt = this.virt;
    virt.addTimer(() => virt.destroyed || virt.qdel(), 50);
  }
}

/** get_mobs_in_radio_ranges(): everyone who can hear any of the radios */
export function getMobsInRadioRanges(radios: readonly Radio[]): Set<Mob> {
  const out = new Set<Mob>();
  for (const R of radios) for (const M of world.mobsInView(R, R.canhearRange)) out.add(M);
  return out;
}

registerType("/atom/movable/virtualspeaker", VirtualSpeaker);
