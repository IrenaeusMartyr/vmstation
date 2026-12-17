// Status displays: the little blue screens on the walls. Evac ones count down the shuttle, supply ones say where
// the cargo shuttle is, ai ones show whatever face the AI picked. Ported from machinery/status_display.dm
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { SSshuttle } from "../shuttle/emergency";
import type { Shuttle } from "../shuttle/shuttle";
import { supplyShuttle } from "../cargo/cargo";
import { ShuttleMode } from "../shuttle/shuttle";
import { isStationLevel } from "../levels";
import { escapeHtml } from "../../engine/atom";
import { addVerb } from "../verbs";

const FONT_COLOR = "#0099ff";
const CHARS_PER_LINE = 5;
const SCROLL_SPEED = 2;

/** What all the evac displays show when the comms console sets them (original "status display" topic) */
export const statusDisplays = {
  mode: "shuttle" as "blank" | "shuttle" | "message" | "alert",
  message1: "",
  message2: "",
  picture: "",
  friend: false,
};


/** What an AI display shows */
export enum AiDisplayMode {
  Blank = 0,
  Emote = 1,
  BlueScreen = 2,
}

export class StatusDisplay extends Machinery {
  override type = "/obj/machinery/status_display";
  message1 = "";
  message2 = "";
  picture = "";
  /** ai displays: the emotion picked by the AI */
  emotion = "Neutral";
  /** ai displays: blank, the AI's face, or its blue screen (SD_BLANK, SD_AI_EMOTE, SD_AI_BSOD) */
  aiMode = AiDisplayMode.Blank;
  /** Where a message too long for its line has scrolled to */
  private index1 = 0;
  private index2 = 0;
  override initialize() {
    super.initialize();
    this.iconState = "frame";
  }
  /** remove_display(): immediately blank the display */
  removeDisplay() {
    this.maptext = null;
    this.setOverlay("");
  }
  /** set_picture(): immediately change the display to the given picture */
  showPicture(state: string) {
    this.maptext = null;
    this.setOverlay(state);
  }
  private setOverlay(state: string) {
    if (this.picture === state) return;
    this.picture = state;
    this.updateIcon();
  }
  /** update_display(): immediately change the display to the given two lines */
  show(line1: string, line2: string) {
    this.setOverlay("");
    this.maptext = line1 || line2 ? `${FONT_COLOR}|${line1.toUpperCase()}\n${line2.toUpperCase()}` : null;
  }
  /** set_message(): the two lines to show, which scroll past when they are too long */
  setMessage(m1: string, m2: string) {
    if (m1 === this.message1 && m2 === this.message2) return;
    this.message1 = m1;
    this.message2 = m2;
    this.index1 = this.index2 = 0;
  }
  /** The default marquee of process() */
  private showMessage() {
    this.show(this.marquee(this.message1, this.index1), this.marquee(this.message2, this.index2));
    this.index1 = this.scrolled(this.message1, this.index1);
    this.index2 = this.scrolled(this.message2, this.index2);
  }
  private marquee(m: string, index: number): string {
    return m.length > CHARS_PER_LINE ? `${m}|${m}`.slice(index, index + CHARS_PER_LINE) : m;
  }
  private scrolled(m: string, index: number): number {
    if (m.length <= CHARS_PER_LINE) return 0;
    index += SCROLL_SPEED;
    return index >= m.length ? index - m.length : index;
  }
  override powerChange() {
    super.powerChange();
    this.process();
  }
  /** ai/process(): the face for the emotion the AI picked */
  private aiDisplay() {
    if (this.aiMode === AiDisplayMode.Blank) return this.removeDisplay();
    if (this.aiMode === AiDisplayMode.BlueScreen) return this.showPicture("ai_bsod");
    const picture = AI_EMOTIONS[this.emotion];
    if (picture) this.showPicture(picture);
  }
  override buildOverlays(): Overlay[] {
    return this.picture && !(this.stat & (NOPOWER | BROKEN)) ? [{ icon: this.icon, state: this.picture }] : [];
  }
  override process() {
    if (this.stat & (NOPOWER | BROKEN)) return this.removeDisplay();
    if (this.isType("/obj/machinery/status_display/supply")) return this.supply();
    if (this.isType("/obj/machinery/status_display/ai")) return this.aiDisplay();
    if (this.isType("/obj/machinery/status_display/shuttle")) return this.shuttleDisplay();
    if (!this.isType("/obj/machinery/status_display/evac")) return this.showMessage();
    const s = statusDisplays;
    if (s.mode === "message") this.setMessage(s.message1, s.message2);
    else if (s.mode !== "alert") this.setMessage("", "");
    if (s.friend) return this.showPicture("ai_friend");
    if (s.mode === "blank") return this.removeDisplay();
    if (s.mode === "message") return this.showMessage();
    if (s.mode === "alert") return this.showPicture(s.picture);
    this.emergencyStatus();
  }
  /** display_shuttle_status(SSshuttle.emergency) */
  emergencyStatus() {
    this.displayShuttleStatus(SSshuttle.emergency);
  }
  /** display_shuttle_status(): the shuttle's mode and timer while it has one (the emergency shuttle's are SSshuttle's) */
  displayShuttleStatus(sh: Shuttle | null) {
    if (!sh) return this.show("shutl?", "");
    const clock = sh === SSshuttle.emergency ? SSshuttle : sh;
    if (clock.timer) {
      const line2 = clock.getTimerStr();
      return this.show(`-${clock.getModeStr()}-`, line2.length > CHARS_PER_LINE ? "error" : line2);
    }
    // The timer might turn back on
    this.removeDisplay();
  }
  /** connect_to_shuttle(): a shuttle display shows the shuttle it was loaded on */
  connectToShuttle(port: Shuttle, _dock: unknown, _idnum: number, override = false) {
    if (!this.isType("/obj/machinery/status_display/shuttle")) return;
    if (this.shuttleId === null || override) this.shuttleId = port.id;
    this.process();
  }
  /** shuttle displays: the shuttle they were loaded on (connect_to_shuttle), or the one mapped as shuttle_id */
  shuttleId: string | null = null;
  shuttle(): Shuttle | null {
    return this.shuttleId ? SSshuttle.getShuttle(this.shuttleId) : null;
  }
  shuttleDisplay() {
    if (!this.shuttleId) return this.removeDisplay();
    this.displayShuttleStatus(this.shuttle());
  }
  /** supply/process(): docked at the station, or the timer; idle anywhere else shows nothing */
  supply() {
    const sh = supplyShuttle();
    // Might be missing in our first update on initialize before shuttles have loaded
    if (!sh) return this.show("CARGO", "shutl?");
    if (sh.mode === ShuttleMode.Idle) {
      if (isStationLevel(sh.z)) return this.show("CARGO", "Docked");
      return this.show("", "");
    }
    const line2 = sh.getTimerStr();
    this.show("CARGO", line2.length > CHARS_PER_LINE ? "Error" : line2);
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (!(this.stat & (NOPOWER | BROKEN))) this.showPicture("ai_bsod");
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.message1 || this.message2) {
      l.push("The display says:");
      if (this.message1) l.push(`\t<tt>${escapeHtml(this.message1)}</tt>`);
      if (this.message2) l.push(`\t<tt>${escapeHtml(this.message2)}</tt>`);
    }
    if (this.isType("/obj/machinery/status_display/evac")) {
      if (statusDisplays.mode === "shuttle" && !statusDisplays.friend) l.push(this.examineShuttle(SSshuttle.emergency));
      else if (!this.message1 && !this.message2) l.push("The display is blank.");
    } else if (this.isType("/obj/machinery/status_display/shuttle")) {
      l.push(this.shuttle() || this.shuttleId ? this.examineShuttle(this.shuttle()) : "The display is blank.");
    } else if (this.isType("/obj/machinery/status_display/supply")) {
      const sh = supplyShuttle();
      let msg: string | null = null;
      if (sh?.mode === ShuttleMode.Idle) {
        if (isStationLevel(sh.z)) msg = "Docked";
      } else if (sh) msg = `${sh.getModeStr()}: ${sh.getTimerStr()}`;
      l.push(msg ? `The display says:<br>\t<tt>${msg}</tt>` : "The display is blank.");
    }
    return l;
  }
  /** examine_shuttle() */
  examineShuttle(sh: Shuttle | null) {
    if (!sh) return "The display says:<br>\t<tt>Shuttle missing!</tt>";
    let mode = "";
    const clock = sh === SSshuttle.emergency ? SSshuttle : sh;
    if (clock.getModeStr()) mode = clock.timer ? `<br>\t<tt>${clock.getModeStr()}: ${clock.getTimerStr()}</tt>` : `<br>\t<tt>${clock.getModeStr()}</tt>`;
    return `The display says:<br>\t<tt>${escapeHtml(sh.name)}</tt>${mode}`;
  }
}

/** Original ai_emotions -> picture states */
export const AI_EMOTIONS: Record<string, string> = {
  "Very Happy": "ai_veryhappy", Happy: "ai_happy", Neutral: "ai_neutral", Unsure: "ai_unsure", Confused: "ai_confused", Sad: "ai_sad",
  BSOD: "ai_bsod", Blank: "ai_off", "Problems?": "ai_trollface", Awesome: "ai_awesome", Facepalm: "ai_facepalm", Thinking: "ai_thinking",
  "Friend Computer": "ai_friend", Dorfy: "ai_urist", "Blue Glow": "ai_sal", "Red Glow": "ai_hal",
};
function aiDisplays(): StatusDisplay[] {
  return [...world.instancesOf(StatusDisplay)].filter((a) => a.isType("/obj/machinery/status_display/ai"));
}
/** ai_statuschange(): the AI picks a face for every AI display. Friend Computer toggles the evac displays' eye */
export function setAiEmotion(ai: Mob, emotion: string) {
  if (ai.incapacitated() || !(emotion in AI_EMOTIONS)) return;
  for (const a of aiDisplays()) {
    a.emotion = emotion;
    a.process();
  }
  if (emotion === "Friend Computer") statusDisplays.friend = !statusDisplays.friend;
}
/** Every AI display to a mode, as ai/Login(), Logout() and death() do */
function setAiDisplays(mode: AiDisplayMode) {
  for (const a of aiDisplays()) {
    a.aiMode = mode;
    if (mode === AiDisplayMode.Emote) a.emotion = "Neutral";
    a.process();
  }
}

addVerb({
  name: "aistatus",
  label: "AI Status",
  category: "AI Commands",
  available: (p) => !!p.mob?.isType("/mob/living/silicon/ai"),
  run: (p, args) => {
    if (!p.mob) return;
    if (args.emotion) return setAiEmotion(p.mob, String(args.emotion));
    p.openWindow({ id: "picker:aistatus", kind: "picker", title: "AI Status", width: 260, height: 420, data: { verb: "aistatus", arg: "emotion", options: Object.keys(AI_EMOTIONS).map((e) => ({ id: e, name: e })) } });
  },
});

world.events.on("aiStatusDisplays", (mode: "blank" | "emote" | "bsod") =>
  setAiDisplays(mode === "emote" ? AiDisplayMode.Emote : mode === "bsod" ? AiDisplayMode.BlueScreen : AiDisplayMode.Blank),
);

registerType("/obj/machinery/status_display", StatusDisplay);
