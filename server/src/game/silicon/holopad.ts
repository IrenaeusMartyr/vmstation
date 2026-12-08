// Holopads (machinery/hologram.dm) and holocalls (datums/holocall.dm). An AI clicks a pad in its camera view to look
// at it, again to project its hologram there, which follows its eye within the pad's range and area (handed over to
// another pad that can show it there). Someone standing on a pad can request an AI or call the pads of another area:
// the pad that answers shows their hologram, which they steer with a remote eye while the room hears them and they
// hear the room. A holodisk in the pad records whoever started the recording, and replays (or loops) it as a hologram.
import { world } from "../../engine/world";
import { escapeHtml, ColourPriority } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Datum } from "../../engine/datum";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { isSubtype, pathOf, resolvedVars, typeExists } from "../../engine/typetree";
import { dmiPath } from "../../engine/iconpaths";
import { CARDINALS, FLY_LAYER, SOUTH, type Overlay } from "@vmstation/shared";
import { Machinery, ACTIVE_POWER_USE, IDLE_POWER_USE, NOPOWER } from "../machinery/machinery";
import { partRating } from "../machinery/construction";
import { RemoteEye } from "../machinery/camera_advanced";
import { Effect } from "../effects/effects";
import { Living } from "../mobs/living";
import { Human, speciesIdOf } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { AI } from "../mobs/silicon";
import { hear, sendSpeech } from "../speech";
import { languageByPath } from "../languages";
import { equipOutfit } from "../jobs";
import { registerUI, openUI, updateUIs, type UIHost } from "../ui";
import { prompts } from "../input";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { addFingerprint, addHiddenprint } from "../forensics";

const HOLOPAD_MAX_DIAL_TIME = 200;
const HOLORECORD_MAX_LENGTH = 200;
const HOLOPAD_PASSIVE_POWER_USAGE = 1;
const HOLOGRAM_POWER_USAGE = 2;
/** getHologramIcon(): an AI's hologram is toned blue and half transparent */
const AI_HOLOGRAM_TONE = "#7db4e1";
const AI_HOLOGRAM_ALPHA = 128;

/** What a recording does next */
export enum HoloRecordCommand {
  Delay = "delay",
  Say = "say",
  Sound = "sound",
  Language = "lang",
  Preset = "preset",
  Rename = "rename",
}
export type HoloRecordEntry = [HoloRecordCommand.Delay, number] | [Exclude<HoloRecordCommand, HoloRecordCommand.Delay>, string];

/** /datum/holorecord: who's recorded, how they look, and what they said */
export class HoloRecord {
  callerName = "Unknown";
  /** caller_image: the recorded person as they looked facing south, base icon first */
  callerImage: Overlay[] = [];
  entries: HoloRecordEntry[] = [];
  /** Initial language, changed by Language entries */
  language: string | null = languageByPath("/datum/language/common");

  setCallerImage(user: Mob) {
    this.callerImage = imageOf(user);
  }
}

/** image(): how something looks facing south, as overlays a hologram can wear */
function imageOf(A: Atom): Overlay[] {
  const ap = A.appearance();
  return [{ icon: ap.icon, state: ap.state, dir: SOUTH }, ...(ap.overlays ?? []).map((o) => ({ ...o }))];
}

/** /datum/preset_holoimage/build_image(): a mob type's icon, or a mannequin of the species in the outfit */
export function buildPresetImage(presetType: string): Overlay[] {
  const v = resolvedVars(presetType);
  const mobType = pathOf(v.nonhumanMobtype);
  if (mobType) {
    const mv = resolvedVars(mobType);
    return [{ icon: dmiPath(String(mv.icon ?? "")), state: String(mv.iconState ?? "") }];
  }
  const mannequin = world.spawn<Human>("/mob/living/carbon/human/dummy", null);
  const species = pathOf(v.speciesType);
  if (species) mannequin.setSpecies(speciesIdOf(species));
  const outfit = pathOf(v.outfitType);
  if (outfit) equipOutfit(mannequin, outfit, { visualsOnly: true });
  mannequin.dir = SOUTH;
  mannequin.updateIcon();
  const image = imageOf(mannequin);
  mannequin.qdel();
  return image;
}

/** /obj/item/disk/holodisk: holds a recording, made at a holopad, copied from another disk, or preset by mappers */
export class Holodisk extends Item {
  override type = "/obj/item/disk/holodisk";
  record: HoloRecord | null = null;
  presetImageType: string | null = null;
  presetRecordText: string | null = null;

  override initialize() {
    super.initialize();
    this.presetImageType = pathOf(this.presetImageType);
    if (this.presetRecordText) this.buildRecord();
  }

  override destroy() {
    this.record = null;
    super.destroy();
  }

  override attackBy(W: Item, user: Mob) {
    if (W instanceof Holodisk) {
      const original = W.record;
      if (original) {
        if (!this.record) this.record = new HoloRecord();
        this.record.callerName = original.callerName;
        this.record.callerImage = original.callerImage;
        this.record.entries = [...original.entries];
        this.record.language = original.language;
        user.toChat(`You copy the record from ${escapeHtml(W.name)} to ${escapeHtml(this.name)} by connecting the ports!`);
        this.name = W.name;
      } else user.toChat(`${escapeHtml(W.name)} has no record on it!`);
    }
    return super.attackBy(W, user);
  }

  /** build_record(): one command and its value a line. The first NAME renames too, as the caller's name starts out "Unknown" */
  buildRecord() {
    const record = (this.record = new HoloRecord());
    for (const line of this.presetRecordText!.split("\n")) {
      const prepared = line.trim();
      if (!prepared) continue;
      const splitpoint = prepared.indexOf(" ");
      if (splitpoint < 0) continue;
      const command = prepared.slice(0, splitpoint);
      const value = prepared.slice(splitpoint + 1);
      switch (command) {
        case "DELAY": {
          const delay = parseFloat(value);
          if (!delay) continue;
          record.entries.push([HoloRecordCommand.Delay, delay]);
          break;
        }
        case "NAME":
          if (!record.callerName) record.callerName = value;
          else record.entries.push([HoloRecordCommand.Rename, value]);
          break;
        case "SAY":
          record.entries.push([HoloRecordCommand.Say, value]);
          break;
        case "SOUND":
          record.entries.push([HoloRecordCommand.Sound, value]);
          break;
        case "LANGUAGE": {
          const language = typeExists(value) && isSubtype(value, "/datum/language") ? languageByPath(value) : null;
          if (language) record.entries.push([HoloRecordCommand.Language, language]);
          break;
        }
        case "PRESET":
          if (typeExists(value) && isSubtype(value, "/datum/preset_holoimage")) record.entries.push([HoloRecordCommand.Preset, value]);
          break;
      }
    }
    record.callerImage = this.presetImageType ? buildPresetImage(this.presetImageType) : [{ icon: dmiPath("icons/mob/animal"), state: "old" }];
  }
}

/** /obj/effect/overlay/holo_pad_hologram */
export class Hologram extends Effect {
  override type = "/obj/effect/overlay/holo_pad_hologram";
  /** Impersonation: whoever it shows, examined in its place */
  impersonation: Living | null = null;
  /** HC: the holocall it belongs to */
  call: Holocall | null = null;
  /** What it looks like: its icon's overlays */
  copied: Overlay[] = [];

  override buildOverlays() {
    return this.copied;
  }

  /** say(): in its selected language */
  speak(message: string) {
    sendSpeech(this, message, 7, [], this.defaultLanguage(), null);
  }

  override examine(user: Mob) {
    if (this.impersonation) return this.impersonation.examine(user);
    return super.examine(user);
  }

  override destroy() {
    this.impersonation = null;
    if (this.call && !this.call.destroyed) this.call.disconnect(this.call.callingHolopad);
    super.destroy();
  }
}

/** /mob/camera/aiEye/remote/holo: the caller's eye at the far pad, taking their hologram wherever it goes */
export class HoloEye extends RemoteEye {
  override type = "/mob/camera/aiEye/remote/holo";

  protected override eyeMoved() {
    const H = this.origin instanceof Holopad ? this.origin : null;
    H?.moveHologram(this.eyeUser, this.getTurf());
  }
}

/** /datum/holocall: one pad ringing others, until one answers and shows the caller's hologram */
export class Holocall extends Datum {
  override type = "/datum/holocall";
  user: Living | null;
  callingHolopad: Holopad | null;
  connectedHolopad: Holopad | null = null;
  /** Everything called, cut down to the pad that answers */
  dialedHolopads: Holopad[] = [];
  eye: HoloEye | null = null;
  hologram: Hologram | null = null;
  callStartTime: number;

  constructor(caller: Living, callingPad: Holopad, callees: Holopad[]) {
    super();
    this.callStartTime = world.time;
    this.user = caller;
    callingPad.outgoingCall = this;
    this.callingHolopad = callingPad;
    for (const H of callees) {
      if (H.destroyed || !H.isOperational()) continue;
      this.dialedHolopads.push(H);
      H.say("Incoming call.");
      H.holoCalls.push(this);
    }
    if (!this.dialedHolopads.length) {
      callingPad.say("Connection failure.");
      this.qdel();
    }
  }

  override destroy() {
    this.user?.removeAction(END_HOLOCALL);
    if (this.eye && !this.eye.destroyed) this.eye.qdel();
    this.eye = null;
    if (this.connectedHolopad && this.hologram && !this.hologram.destroyed) {
      this.hologram = null;
      if (this.user) this.connectedHolopad.clearHolo(this.user);
    }
    this.user = null;
    // The hologram outlived its holopad
    if (this.hologram && !this.hologram.destroyed) {
      this.hologram.call = null;
      this.hologram.qdel();
    }
    this.hologram = null;
    for (const H of this.dialedHolopads) H.holoCalls = H.holoCalls.filter((HC) => HC !== this);
    this.dialedHolopads = [];
    if (this.callingHolopad) {
      this.callingHolopad.outgoingCall = null;
      this.callingHolopad.setLightsAndPower();
      this.callingHolopad = null;
    }
    if (this.connectedHolopad) {
      this.connectedHolopad.setLightsAndPower();
      this.connectedHolopad = null;
    }
    super.destroy();
  }

  /** Disconnect(): a pad leaves the call gracefully, telling the other end */
  disconnect(H: Holopad | null) {
    if (H && H === this.connectedHolopad) this.callingHolopad?.say(`${H.getTurf()?.area.name ?? "Unknown"} holopad disconnected.`);
    else if (H && H === this.callingHolopad && this.connectedHolopad) this.connectedHolopad.say(`${this.user?.name ?? "Unknown"} disconnected.`);
    this.connectionFailure(H, true);
  }

  /** ConnectionFailure(): a pad drops out. The call ends with either end, or once nobody's left ringing */
  connectionFailure(H: Holopad | null, graceful = false) {
    if (H && (H === this.connectedHolopad || H === this.callingHolopad)) {
      if (!graceful && H !== this.callingHolopad) this.callingHolopad?.say("Connection failure.");
      this.qdel();
      return;
    }
    if (H) {
      H.holoCalls = H.holoCalls.filter((HC) => HC !== this);
      this.dialedHolopads = this.dialedHolopads.filter((P) => P !== H);
    }
    if (!this.dialedHolopads.length) {
      if (graceful) this.callingHolopad?.say("Call rejected.");
      this.qdel();
    }
  }

  /** Answer(): the other pads hang up, and the caller's hologram and eye appear at this one */
  answer(H: Holopad) {
    if (H === this.callingHolopad) throw new Error("How cute, a holopad tried to answer itself.");
    if (!this.dialedHolopads.includes(H)) return;
    if (this.connectedHolopad) throw new Error("Multi-connection holocall");
    for (const I of [...this.dialedHolopads]) if (I !== H) this.disconnect(I);
    for (const HC of [...H.holoCalls]) if (HC !== this) HC.disconnect(H);
    this.connectedHolopad = H;
    if (!this.check()) return;
    const user = this.user!;
    const hologram = H.activateHolo(user);
    if (!hologram) return;
    this.hologram = hologram;
    hologram.call = this;
    const eye = world.spawn<HoloEye>("/mob/camera/aiEye/remote/holo", null);
    this.eye = eye;
    eye.origin = H;
    eye.eyeInitialized = true;
    eye.eyeUser = user;
    eye.name = `Camera Eye (${user.name})`;
    user.remoteControl = eye;
    user.resetPerspective(eye);
    eye.setEyeLoc(H.getTurf());
    user.addAction({ id: END_HOLOCALL, name: "End Holocall", icon: "icons/mob/actions/actions_silicon", state: "camera_off", use: () => this.disconnect(this.callingHolopad) });
  }

  /** Check(): the pads still work, and the caller is still on theirs and able, and is answered in time */
  check(): boolean {
    for (const H of [...this.dialedHolopads]) if (!H.isOperational()) this.connectionFailure(H);
    if (this.destroyed) return false;
    const user = this.user;
    const calling = this.callingHolopad;
    let ok = !!user && !user.destroyed && !user.incapacitated() && !!calling && !calling.destroyed && calling.isOperational() && user.loc === calling.loc;
    if (ok && !this.connectedHolopad) {
      ok = world.time < this.callStartTime + HOLOPAD_MAX_DIAL_TIME;
      if (!ok) {
        calling!.say("No answer received.");
        calling!.screen = HolopadScreen.Menu;
      }
    }
    if (!ok) this.qdel();
    return ok;
  }
}

const END_HOLOCALL = "end_holocall";

/** temp: what the pad's window shows in place of its menu */
export enum HolopadScreen {
  Menu,
  AIRequested,
  AIAlreadyRequested,
  MustStandOnPad,
  Dialing,
  Replaying,
  Recording,
}

/** One line of the pad's window: a link, a rule, or text */
type HolopadLine = { act: string; label: string; params?: Record<string, unknown> } | { rule: true } | { text: string };

/** /obj/machinery/holopad */
export class Holopad extends Machinery implements UIHost {
  override type = "/obj/machinery/holopad";
  uiKind = "holopad";
  uiSize: [number, number] = [300, 175];
  /** The pads that take calls and hand AI holograms on */
  static readonly holopads = new Set<Holopad>();
  /** Calls answer themselves after a few rings (a debugging aid) */
  static forceAnswerCall = false;
  /** masters: who's projected here, and their holograms */
  readonly masters = new Map<Mob, Hologram>();
  /** holorays: the ray to each hologram */
  readonly holorays = new Map<Mob, Effect>();
  lastRequest = 0;
  /** How far a hologram can go from the pad */
  holoRange = 5;
  screen = HolopadScreen.Menu;
  holoCalls: Holocall[] = [];
  outgoingCall: Holocall | null = null;
  disk: Holodisk | null = null;
  replayMode = false;
  loopMode = false;
  recordMode = false;
  recordStart = 0;
  recordUser: Mob | null = null;
  replayHolo: Hologram | null = null;
  ringing = false;
  /** Which way the replay hologram stands off the pad: 0 on it, then each cardinal */
  offset = 0;
  /** It takes and makes calls, and AIs can use it */
  onNetwork = true;
  /** open_machine(): pried open while unpowered */
  stateOpen = false;

  override initialize() {
    super.initialize();
    if (this.onNetwork) Holopad.holopads.add(this);
  }

  override destroy() {
    this.outgoingCall?.connectionFailure(this);
    for (const HC of [...this.holoCalls]) HC.connectionFailure(this);
    for (const master of [...this.masters.keys()]) this.clearHolo(master);
    if (this.replayMode) this.replayStop();
    if (this.recordMode) this.recordStop();
    this.disk?.qdel();
    this.disk = null;
    Holopad.holopads.delete(this);
    super.destroy();
  }

  override powerChange() {
    if (this.powered()) {
      this.stat &= ~NOPOWER;
      return;
    }
    this.stat |= NOPOWER;
    if (this.replayMode) this.replayStop();
    if (this.recordMode) this.recordStop();
    this.outgoingCall?.connectionFailure(this);
  }

  override objBreak() {
    super.objBreak();
    this.outgoingCall?.connectionFailure(this);
  }

  /** RefreshParts(): four tiles, and one more for each capacitor rating */
  refreshParts() {
    this.holoRange = 4 + partRating(this, "/obj/item/stock_parts/capacitor");
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (world.adjacent(user, this) || user instanceof Observer) l.push(`<span class='notice'>The status display reads: Current projection range: <b>${this.holoRange}</b> units.</span>`);
    return l;
  }

  /** default_deconstruction_screwdriver(user, "holopad_open", "holopad0") */
  override screwdriverAct(user: Mob, tool: Item) {
    if (this.flags1 & NODECONSTRUCT_1) return false;
    tool.playToolSound(this, 50);
    this.panelOpen = !this.panelOpen;
    this.iconState = this.panelOpen ? "holopad_open" : "holopad0";
    user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the maintenance hatch of ${escapeHtml(this.name)}.</span>`);
    return true;
  }

  /** default_pry_open(), then default_deconstruction_crowbar() */
  override crowbarAct(user: Mob, tool: Item) {
    if (!(this.stateOpen || this.panelOpen || this.isOperational() || this.flags1 & NODECONSTRUCT_1)) {
      tool.playToolSound(this, 50);
      this.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} pries open ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You pry open ${escapeHtml(this.name)}.</span>`);
      this.openMachine();
      return true;
    }
    return super.crowbarAct(user, tool);
  }

  /** open_machine(): everything inside falls out, the disk included, though the pad keeps hold of it */
  openMachine() {
    this.stateOpen = true;
    this.density = false;
    const T = this.getTurf();
    for (const A of [...this.contents]) A.forceMove(T);
    this.updateIcon();
    updateUIs(this);
  }

  override async wrenchAct(user: Mob, tool: Item) {
    return (await this.defaultUnfastenWrench(user, tool)) !== 0;
  }

  override attackBy(P: Item, user: Mob, params?: Record<string, unknown>) {
    if (P instanceof Holodisk) {
      if (this.disk) {
        user.toChat(`<span class='notice'>There's already a disk inside ${escapeHtml(this.name)}</span>`);
        return true;
      }
      if (!user.transferItemTo(P, this)) return true;
      user.toChat(`<span class='notice'>You insert ${escapeHtml(P.name)} into ${escapeHtml(this.name)}</span>`);
      this.disk = P;
      updateUIs(this);
      return true;
    }
    return super.attackBy(P, user, params);
  }

  /** ui_interact(): people only, while it's working and not calling out */
  override attackHand(user: Mob) {
    if (!(user instanceof Human)) return false;
    if (this.outgoingCall || user.incapacitated() || !this.isOperational()) return false;
    user.setMachine(this);
    openUI(user, this);
    return true;
  }

  uiData(_user: Mob) {
    const lines: HolopadLine[] = [];
    const menu = { act: "mainmenu", label: "Main Menu" };
    switch (this.screen) {
      case HolopadScreen.AIRequested:
        lines.push({ text: "You requested an AI's presence." }, menu);
        break;
      case HolopadScreen.AIAlreadyRequested:
        lines.push({ text: "A request for AI presence was already sent recently." }, menu);
        break;
      case HolopadScreen.MustStandOnPad:
        lines.push({ text: "You must stand on the holopad to make a call!" }, menu);
        break;
      case HolopadScreen.Dialing:
        lines.push({ text: "Dialing..." }, menu);
        break;
      case HolopadScreen.Replaying:
        lines.push({ text: "Replaying..." }, { act: "offset", label: "Change offset" }, { act: "replay_stop", label: "End replay" });
        break;
      case HolopadScreen.Recording:
        lines.push({ text: "Recording..." }, { act: "record_stop", label: "End recording." });
        break;
      case HolopadScreen.Menu:
        lines.push(...this.menuLines());
        break;
    }
    return { lines };
  }

  private menuLines(): HolopadLine[] {
    const lines: HolopadLine[] = [];
    if (this.onNetwork) lines.push({ act: "AIrequest", label: "Request an AI's presence" }, { act: "Holocall", label: "Call another holopad" });
    if (this.disk) {
      if (this.disk.record) lines.push({ act: "replay_start", label: "Replay disk recording" }, { act: "loop_start", label: "Loop disk recording" }, { act: "record_clear", label: "Clear disk recording" });
      else lines.push({ act: "record_start", label: "Start new recording" });
      lines.push({ act: "disk_eject", label: "Eject disk" });
    }
    if (this.holoCalls.length) lines.push({ rule: true });
    if (!this.onNetwork) return lines;
    let oneAnswered = false;
    let oneUnanswered = false;
    for (const HC of this.holoCalls) {
      if (HC.connectedHolopad !== this) {
        lines.push({ act: "connectcall", label: `Answer call from ${HC.callingHolopad?.getTurf()?.area.name ?? "Unknown"}`, params: { call: HC.id } });
        oneUnanswered = true;
      } else oneAnswered = true;
    }
    if (oneAnswered && oneUnanswered) lines.push({ rule: true });
    for (const HC of this.holoCalls) if (HC.connectedHolopad === this) lines.push({ act: "disconnectcall", label: `Disconnect call from ${HC.user?.name ?? "Unknown"}`, params: { call: HC.id } });
    return lines;
  }

  /** Topic(): not for AIs, and only while it works */
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (user instanceof AI) return false;
    addFingerprint(this, user);
    if (!this.isOperational()) return false;
    switch (action) {
      case "AIrequest":
        if (this.lastRequest + 200 < world.time) {
          this.lastRequest = world.time;
          this.screen = HolopadScreen.AIRequested;
          const area = this.getTurf()?.area.name ?? "Unknown";
          for (const A of world.mobs) {
            if (!(A instanceof AI) || !A.client) continue;
            A.toChat(`<span class='info'>Your presence is requested at <a href='#' data-action='ui' data-ui='holopad' data-act='jumptoholopad' data-pad='${this.id}'>the ${escapeHtml(area)}</a>.</span>`);
          }
        } else this.screen = HolopadScreen.AIAlreadyRequested;
        break;
      case "Holocall": {
        if (this.outgoingCall) return false;
        this.screen = HolopadScreen.MustStandOnPad;
        if (user.loc !== this.loc) break;
        const callnames = new Map<string, Holopad[]>();
        for (const I of Holopad.holopads) {
          const A = I.getTurf()?.area;
          if (!A) continue;
          const pads = callnames.get(A.name) ?? [];
          pads.push(I);
          callnames.set(A.name, pads);
        }
        callnames.delete(this.getTurf()?.area.name ?? "");
        const result = await prompts.choose(user, "Choose an area to call", [...callnames.keys()]);
        if (user.destroyed || !result || this.outgoingCall) return false;
        if (user.loc === this.loc && user instanceof Living) {
          this.screen = HolopadScreen.Dialing;
          new Holocall(user, this, callnames.get(result)!);
        }
        break;
      }
      case "connectcall": {
        const HC = this.holoCalls.find((C) => C.id === Number(params.call));
        if (HC && !HC.destroyed) HC.answer(this);
        this.screen = HolopadScreen.Menu;
        break;
      }
      case "disconnectcall": {
        const HC = this.holoCalls.find((C) => C.id === Number(params.call));
        if (HC && !HC.destroyed) HC.disconnect(this);
        this.screen = HolopadScreen.Menu;
        break;
      }
      case "mainmenu":
        this.screen = HolopadScreen.Menu;
        this.outgoingCall?.disconnect(null);
        break;
      case "disk_eject":
        if (this.disk && !this.replayMode) {
          this.disk.forceMove(this.getTurf());
          this.disk = null;
        }
        break;
      case "replay_stop":
        this.replayStop();
        break;
      case "replay_start":
        this.replayStart();
        break;
      case "loop_start":
        this.loopMode = true;
        this.replayStart();
        break;
      case "record_start":
        this.recordStartBy(user);
        break;
      case "record_stop":
        this.recordStop();
        break;
      case "record_clear":
        this.recordClear();
        break;
      case "offset": {
        this.offset = this.offset >= 4 ? 0 : this.offset + 1;
        const T = this.offset ? this.getTurf()?.getStep(CARDINALS[this.offset - 1]) ?? null : this.getTurf();
        this.replayHolo?.forceMove(T);
        break;
      }
      default:
        return false;
    }
    updateUIs(this);
    return true;
  }

  /** attack_ai(): look at the pad, then project here, then stop. AIs can't answer calls (no meta-ing the satellite) */
  override attackAI(user: Mob) {
    if (!(user instanceof AI) || !this.onNetwork) return true;
    const eye = user.aiEye;
    if (!eye) return true;
    if (eye.loc !== this.loc) eye.setEyeLoc(this.getTurf());
    else if (!this.masters.has(user)) this.activateHolo(user);
    else this.clearHolo(user);
    return true;
  }

  /** AIAltClick(): stop the ringing */
  override aiAltClick(user: Mob) {
    this.hangupAllCalls();
    addHiddenprint(this, user);
  }

  hangupAllCalls() {
    for (const HC of [...this.holoCalls]) HC.disconnect(this);
  }

  override process() {
    for (const master of [...this.masters.keys()]) if (!this.isOperational() || !this.validateUser(master)) this.clearHolo(master);
    this.outgoingCall?.check();
    this.ringing = false;
    for (const HC of [...this.holoCalls]) {
      if (HC.connectedHolopad === this) continue;
      if (Holopad.forceAnswerCall && world.time > HC.callStartTime + HOLOPAD_MAX_DIAL_TIME / 2) {
        HC.answer(this);
        break;
      }
      // Can't answer calls while calling
      if (this.outgoingCall) HC.disconnect(this);
      else {
        this.playSound("sound/machines/twobeep.ogg", 100);
        this.ringing = true;
      }
    }
    this.updateIcon();
    return undefined;
  }

  /** activate_holo(): an AI's chosen hologram where its eye is on the pad, or anyone else as they look */
  activateHolo(user: Living): Hologram | null {
    const ai = user instanceof AI ? user : null;
    if (!this.isOperational() || (ai && ai.aiEye?.loc !== this.loc)) {
      user.toChat("<span class='danger'>ERROR:</span> Unable to project hologram.");
      return null;
    }
    if (ai && ai.current instanceof Holopad) {
      user.toChat("<span class='danger'>ERROR:</span> Image feed in progress.");
      return null;
    }
    const hologram = world.spawn<Hologram>("/obj/effect/overlay/holo_pad_hologram", this.loc);
    if (ai) {
      hologram.icon = ai.holoIcon.icon;
      hologram.iconState = ai.holoIcon.state;
      hologram.copied = [...(ai.holoIcon.overlays ?? [])];
      hologram.alpha = AI_HOLOGRAM_ALPHA;
      hologram.addAtomColour(AI_HOLOGRAM_TONE, ColourPriority.Fixed);
    } else {
      const ap = user.appearance();
      hologram.icon = ap.icon;
      hologram.iconState = ap.state;
      hologram.copied = (ap.overlays ?? []).map((o) => ({ ...o }));
      hologram.alpha = 100;
      hologram.addAtomColour("#77abff", ColourPriority.Fixed);
      hologram.impersonation = user;
    }
    // copy_known_languages_from(user, replace = TRUE)
    hologram.languages = [...user.languages];
    hologram.shadowLanguages = [...user.shadowLanguages];
    hologram.mouseOpacity = 0;
    hologram.layer = FLY_LAYER;
    hologram.anchored = true;
    hologram.name = `${user.name} (Hologram)`;
    hologram.lightRange = 2;
    hologram.updateIcon();
    this.setHolo(user, hologram);
    this.visibleMessage(`<span class='notice'>A holographic image of ${escapeHtml(user.name)} flickers to life before your eyes!</span>`);
    return hologram;
  }

  /** SetLightsAndPower(): drawing more, and lit, for each hologram and call, and while replaying */
  setLightsAndPower() {
    const totalUsers = this.masters.size + this.holoCalls.length;
    this.usePower = totalUsers > 0 ? ACTIVE_POWER_USE : IDLE_POWER_USE;
    this.activePowerUsage = HOLOPAD_PASSIVE_POWER_USAGE + HOLOGRAM_POWER_USAGE * totalUsers;
    this.lightRange = totalUsers || this.replayMode ? 2 : 0;
    this.updateIcon();
  }

  override updateIconState() {
    const totalUsers = this.masters.size + this.holoCalls.length;
    if (this.ringing) this.iconState = "holopad_ringing";
    else if (totalUsers || this.replayMode) this.iconState = "holopad1";
    else this.iconState = "holopad0";
  }

  setHolo(user: Mob, h: Hologram) {
    this.masters.set(user, h);
    this.holorays.set(user, world.spawn<Effect>("/obj/effect/overlay/holoray", this.loc));
    if (user instanceof AI) user.current = this;
    this.setLightsAndPower();
    this.updateHoloray(user);
    return true;
  }

  clearHolo(user: Mob) {
    this.masters.get(user)?.qdel();
    this.unsetHolo(user);
    return true;
  }

  unsetHolo(user: Mob) {
    if (user instanceof AI && user.current === this) user.current = null;
    this.masters.delete(user);
    this.holorays.get(user)?.qdel();
    this.holorays.delete(user);
    this.setLightsAndPower();
    return true;
  }

  /** transfer_to_nearby_pad(): another pad that can show the hologram there takes it. Not a holocall's */
  transferToNearbyPad(T: Turf, owner: Mob) {
    const h = this.masters.get(owner);
    if (!h || h.call) return false;
    for (const another of Holopad.holopads) {
      if (another === this || !another.validateLocation(T)) continue;
      this.unsetHolo(owner);
      if (another.masters.has(owner)) another.clearHolo(owner);
      another.setHolo(owner, h);
      return true;
    }
    return false;
  }

  validateUser(user: Mob) {
    return !user.destroyed && !user.incapacitated() && !!user.client;
  }

  /** validate_location(): within range and in the pad's own area */
  validateLocation(T: Turf) {
    return T.z === this.z && Math.max(Math.abs(T.x - this.x), Math.abs(T.y - this.y)) <= this.holoRange && T.area === this.getTurf()?.area;
  }

  /** move_hologram(): follow the eye, handing it on or ending it once it's out of reach */
  moveHologram(user: Mob | null, newTurf: Turf | null) {
    const holo = user && this.masters.get(user);
    if (!user || !holo || !newTurf) return true;
    let transferred = false;
    if (!this.validateLocation(newTurf)) {
      if (!this.transferToNearbyPad(newTurf, user)) {
        this.clearHolo(user);
        return false;
      }
      transferred = true;
    }
    holo.forceMove(newTurf);
    if (!transferred) this.updateHoloray(user);
    return true;
  }

  /** update_holoray(): the ray turned towards the hologram and stretched to reach it */
  updateHoloray(user: Mob) {
    const holo = this.masters.get(user);
    const ray = this.holorays.get(user);
    if (!holo || !ray) return;
    const disty = holo.y - ray.y;
    const distx = holo.x - ray.x;
    let angle: number;
    if (!disty) angle = distx >= 0 ? 90 : 270;
    else {
      angle = (Math.atan(distx / disty) * 180) / Math.PI;
      if (disty < 0) angle += 180;
      else if (distx < 0) angle += 360;
    }
    ray.turn = angle;
    ray.scaleY = Math.sqrt(distx * distx + disty * disty);
  }

  // ---- recorded messages ----

  /** setup_replay_holo() */
  setupReplayHolo(record: HoloRecord) {
    const hologram = world.spawn<Hologram>("/obj/effect/overlay/holo_pad_hologram", this.loc);
    hologram.copied = [...record.callerImage];
    hologram.alpha = 170;
    hologram.addAtomColour("#77abff", ColourPriority.Fixed);
    hologram.dir = SOUTH;
    hologram.grantAllLanguages(true);
    hologram.selectedLanguage = record.language;
    hologram.mouseOpacity = 0;
    hologram.layer = FLY_LAYER;
    hologram.anchored = true;
    hologram.name = `${record.callerName} (Hologram)`;
    hologram.lightRange = 2;
    hologram.updateIcon();
    this.visibleMessage(`<span class='notice'>A holographic image of ${escapeHtml(record.callerName)} flickers to life before your eyes!</span>`);
    return hologram;
  }

  replayStart() {
    if (this.replayMode || !this.disk?.record) return;
    this.replayMode = true;
    this.replayHolo = this.setupReplayHolo(this.disk.record);
    this.screen = HolopadScreen.Replaying;
    this.setLightsAndPower();
    this.replayEntry(1);
  }

  replayStop() {
    if (!this.replayMode) return;
    this.replayMode = false;
    this.loopMode = false;
    this.offset = 0;
    this.screen = HolopadScreen.Menu;
    this.replayHolo?.qdel();
    this.replayHolo = null;
    this.setLightsAndPower();
    updateUIs(this);
  }

  /** record_start() */
  recordStartBy(user: Mob) {
    if (!this.disk || this.disk.record) return;
    this.disk.record = new HoloRecord();
    this.recordMode = true;
    this.recordStart = world.time;
    this.recordUser = user;
    this.disk.record.setCallerImage(user);
    this.screen = HolopadScreen.Recording;
  }

  /** record_message(): the words, after however long since the last, and a change of language between */
  recordMessage(speaker: Atom, message: string, language: string | null) {
    const record = this.disk?.record;
    if (!this.recordMode || !record) return;
    if ((!record.callerName || record.callerName === "Unknown") && speaker instanceof Living) record.callerName = speaker.name;
    if (!record.language) record.language = language;
    else if (language !== record.language && language) record.entries.push([HoloRecordCommand.Language, language]);
    let currentDelay = 0;
    for (const entry of record.entries) if (entry[0] === HoloRecordCommand.Delay) currentDelay += entry[1];
    const timeDelta = world.time - this.recordStart - currentDelay;
    if (timeDelta >= 1) record.entries.push([HoloRecordCommand.Delay, timeDelta]);
    record.entries.push([HoloRecordCommand.Say, message]);
    if (record.entries.length >= HOLORECORD_MAX_LENGTH) this.recordStop();
  }

  /**
   * replay_entry(): play entries until a delay, which picks up after it. A recording with no entries shows until
   * stopped; a looped one with no delays runs into the original's recursion limit, and is left showing, silent
   */
  replayEntry(entryNumber: number) {
    let wrapped = false;
    for (;;) {
      if (!this.replayMode) return;
      const record = this.disk?.record;
      if (!record?.entries.length) return;
      if (record.entries.length < entryNumber) {
        if (!this.loopMode) {
          this.replayStop();
          return;
        }
        if (wrapped) return;
        wrapped = true;
        entryNumber = 1;
      }
      const entry = record.entries[entryNumber - 1];
      const holo = this.replayHolo;
      switch (entry[0]) {
        case HoloRecordCommand.Say:
          holo?.speak(entry[1]);
          break;
        case HoloRecordCommand.Sound:
          this.playSound(entry[1], 50, true);
          break;
        case HoloRecordCommand.Delay: {
          const next = entryNumber + 1;
          this.addTimer(() => this.replayEntry(next), entry[1]);
          return;
        }
        case HoloRecordCommand.Language:
          if (holo) holo.selectedLanguage = entry[1];
          break;
        case HoloRecordCommand.Preset:
          if (holo) {
            holo.copied = buildPresetImage(entry[1]);
            holo.updateIcon();
          }
          break;
        case HoloRecordCommand.Rename:
          if (holo) holo.name = `${entry[1]} (Hologram)`;
          break;
      }
      entryNumber++;
    }
  }

  recordStop() {
    if (!this.recordMode) return;
    this.recordMode = false;
    this.screen = HolopadScreen.Menu;
    this.recordUser = null;
    updateUIs(this);
  }

  recordClear() {
    if (this.disk?.record) this.disk.record = null;
    updateUIs(this);
  }

  /** remove_eye_control(): a holocall's eye gives the caller their view back */
  removeEyeControl(user: Mob) {
    if (user.client) user.resetPerspective(null);
    user.remoteControl = null;
  }

  /** Hear(): AIs projected here hear the room, so does the caller at the pad that answered, the caller's words come
   * out of their hologram, and the recording takes down its speaker's */
  hearSpeech(speaker: Atom, message: string, language: string | null, spans: string[], mode: string | null) {
    for (const [master, holo] of this.masters) if (master instanceof AI && holo && speaker !== master) master.relaySpeech(speaker, message);
    for (const HC of this.holoCalls) if (HC.connectedHolopad === this && speaker !== HC.hologram && HC.user) hear(HC.user, speaker, language, message, spans, mode);
    if (this.outgoingCall && speaker === this.outgoingCall.user) this.outgoingCall.hologram?.speak(message);
    if (this.recordMode && speaker === this.recordUser) this.recordMessage(speaker, message, language);
  }
}


/** /obj/machinery/holopad/tutorial: off the network, it plays its disk when someone comes near or it's used */
export class TutorialHolopad extends Holopad {
  override type = "/obj/machinery/holopad/tutorial";
  proximityRange = 1;

  override initialize() {
    super.initialize();
    if (this.proximityRange) tutorialPads.add(this);
    // A disk mapped on top goes in
    const disk = (this.loc?.contents ?? []).find((A): A is Holodisk => A instanceof Holodisk);
    if (disk && !this.disk) {
      disk.forceMove(this);
      this.disk = disk;
    }
  }

  override destroy() {
    tutorialPads.delete(this);
    super.destroy();
  }

  override attackHand(user: Mob) {
    if (user.incapacitated() || !this.isOperational()) return false;
    if (this.replayMode) this.replayStop();
    else if (this.disk?.record) this.replayStart();
    return true;
  }

  /** HasProximity() */
  hasProximity(AM: Movable) {
    if (!(AM instanceof Living)) return;
    if (!this.replayMode && this.disk?.record) this.replayStart();
  }
}

const tutorialPads = new Set<TutorialHolopad>();
world.events.on("mobMoved", (M: Mob) => {
  for (const H of tutorialPads) {
    const T = H.getTurf();
    if (T && M.z === T.z && Math.max(Math.abs(M.x - T.x), Math.abs(M.y - T.y)) <= H.proximityRange) H.hasProximity(M);
  }
});

// Holopads hear what's said in view of them (HEAR_1)
world.events.on("hear", (speaker: Atom, message: string, language: string, _mode: string, range: number, source: Atom, spans: string[] = [], mode: string | null = null) => {
  for (const H of [...world.instancesOf(Holopad)]) {
    if (H.destroyed || !world.inView(source ?? speaker, H, range ?? 7)) continue;
    H.hearSpeech(speaker, message, language || null, spans, mode);
  }
});

// setLoc(): an AI's hologram follows its eye
world.events.on("aiEyeMoved", (ai: AI, eye: Atom) => {
  if (ai.current instanceof Holopad) ai.current.moveHologram(ai, eye.getTurf());
});

// holopad_talk(): the AI's words come out of the pad, in its voice
world.events.on("holopadSpeech", (pad: Holopad, ai: AI, message: string, language: string) => {
  sendSpeech(ai, message, 7, ["robot"], language, null, pad);
});

// The AI's link to a pad that requested it: attack_ai(), as if clicked
registerUI("holopad", (p, action, params) => {
  const ai = p.mob;
  if (action !== "jumptoholopad" || !(ai instanceof AI)) return;
  const pad = world.get(Number(params.pad));
  if (pad instanceof Holopad) pad.attackAI(ai);
  else ai.toChat("<span class='notice'>Unable to locate the holopad.</span>");
});

registerType("/obj/machinery/holopad", Holopad);
registerType("/obj/machinery/holopad/tutorial", TutorialHolopad);
registerType("/obj/effect/overlay/holo_pad_hologram", Hologram);
registerType("/mob/camera/aiEye/remote/holo", HoloEye);
registerType("/obj/item/disk/holodisk", Holodisk);
