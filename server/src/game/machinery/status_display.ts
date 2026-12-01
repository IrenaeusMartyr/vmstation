// Status displays: the little blue screens on the walls. Evac ones count down the shuttle, supply ones say where
// the cargo shuttle is, ai ones show whatever face the AI picked. Ported from machinery/status_display.dm
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { SSshuttle } from "../shuttle/emergency";
import type { Shuttle } from "../shuttle/shuttle";
import { cargo } from "../cargo/cargo";
import { escapeHtml } from "../../engine/atom";
import { addVerb } from "../verbs";

const FONT_COLOR = "#0099ff";
const CHARS_PER_LINE = 5;
const MODE_STR: Record<string, string> = { called: "ETA", recalled: "RCL", docked: "ETD", escape: "ESC" };

/** What all the evac displays show when the comms console sets them (original "status display" topic) */
export const statusDisplays = {
  mode: "shuttle" as "blank" | "shuttle" | "message" | "alert",
  message1: "",
  message2: "",
  picture: "",
  friend: false,
};

const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export class StatusDisplay extends Machinery {
  override type = "/obj/machinery/status_display";
  message1 = "";
  message2 = "";
  picture = "";
  /** ai displays: the emotion picked by the AI (original ai_emotion) */
  emotion = "";
  private scroll = 0;
  override initialize() {
    super.initialize();
    this.iconState = "frame";
  }
  /** Line 1 and 2. Long messages scroll like the original */
  show(l1: string, l2: string) {
    this.message1 = l1;
    this.message2 = l2;
    const cut = (s: string) => (s.length <= CHARS_PER_LINE ? s : (s + "   " + s).slice(this.scroll % (s.length + 3), (this.scroll % (s.length + 3)) + CHARS_PER_LINE));
    const txt = `${FONT_COLOR}|${cut(l1)}\n${cut(l2)}`;
    this.picture = "";
    this.maptext = l1 || l2 ? txt : null;
    this.updateIcon();
  }
  showPicture(state: string) {
    this.maptext = null;
    this.message1 = this.message2 = "";
    if (this.picture !== state) {
      this.picture = state;
      this.updateIcon();
    }
  }
  override buildOverlays(): Overlay[] {
    return this.picture && !(this.stat & (NOPOWER | BROKEN)) ? [{ icon: this.icon, state: this.picture }] : [];
  }
  override process() {
    this.scroll++;
    if (this.stat & (NOPOWER | BROKEN)) {
      this.maptext = null;
      if (this.picture) this.showPicture("");
      return;
    }
    if (this.isType("/obj/machinery/status_display/supply")) return this.supply();
    if (this.isType("/obj/machinery/status_display/ai")) return this.emotion ? this.showPicture(this.emotion) : this.show("", "");
    if (this.isType("/obj/machinery/status_display/shuttle")) return this.shuttleDisplay();
    // Evac (and plain ones)
    const s = statusDisplays;
    if (s.friend) return this.showPicture("ai_friend");
    if (s.mode === "blank") return this.show("", "");
    if (s.mode === "message") return this.show(s.message1, s.message2);
    if (s.mode === "alert") return this.showPicture(s.picture);
    this.emergencyStatus();
  }
  /** display_shuttle_status(SSshuttle.emergency) */
  emergencyStatus() {
    const m = MODE_STR[SSshuttle.mode];
    if (!SSshuttle.emergency) return this.show("shutl?", "");
    if (m) {
      const t = fmt(SSshuttle.timeLeft());
      return this.show(`-${m}-`, t.length > CHARS_PER_LINE ? "error" : t);
    }
    this.show("", "");
  }
  /** shuttle displays: the shuttle they were mapped onto (connect_to_shuttle), or the one named by shuttle_id */
  shuttleId: string | null = null;
  shuttle(): Shuttle | null {
    if (!this.shuttleId) {
      const area = this.getTurf()?.area;
      const on = [...SSshuttle.shuttles.values()].find((sh) => sh.area && sh.area === area);
      if (on) this.shuttleId = on.id;
    }
    return this.shuttleId ? SSshuttle.shuttles.get(this.shuttleId) ?? null : null;
  }
  shuttleDisplay() {
    if (!this.shuttleId && !this.shuttle()) return this.show("", "");
    const sh = this.shuttle();
    if (!sh) return this.show("shutl?", "");
    // only the emergency shuttle runs a timer the display can read; the rest show nothing until they do
    if (sh === SSshuttle.emergency) return this.emergencyStatus();
    this.show("", "");
  }
  supply() {
    const sh = SSshuttle.shuttles.get("supply");
    if (!sh) return this.show("CARGO", "shutl?");
    if (cargo.moving) return this.show("CARGO", "moving");
    this.show("CARGO", sh.currentDock === "supply_home" ? "Docked" : "Away");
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
      const sh = SSshuttle.shuttles.get("supply");
      const msg = cargo.moving ? "In transit" : sh?.currentDock === "supply_home" ? "Docked" : null;
      l.push(msg ? `The display says:<br>\t<tt>${msg}</tt>` : "The display is blank.");
    }
    return l;
  }
  /** examine_shuttle() */
  examineShuttle(sh: Shuttle | null) {
    if (!sh) return "The display says:<br>\t<tt>Shuttle missing!</tt>";
    let mode = "";
    if (sh === SSshuttle.emergency && MODE_STR[SSshuttle.mode]) mode = `<br>\t<tt>${MODE_STR[SSshuttle.mode]}: ${fmt(SSshuttle.timeLeft())}</tt>`;
    return `The display says:<br>\t<tt>${escapeHtml(sh.name)}</tt>${mode}`;
  }
}

/** Original ai_emotions -> picture states */
export const AI_EMOTIONS: Record<string, string> = {
  "Very Happy": "ai_veryhappy", Happy: "ai_happy", Neutral: "ai_neutral", Unsure: "ai_unsure", Confused: "ai_confused", Sad: "ai_sad",
  BSOD: "ai_bsod", Blank: "ai_off", "Problems?": "ai_trollface", Awesome: "ai_awesome", Facepalm: "ai_facepalm", Thinking: "ai_thinking",
  "Friend Computer": "ai_friend", Dorfy: "ai_urist", "Blue Glow": "ai_sal", "Red Glow": "ai_hal",
};
/** The AI picking a face for its displays (original ai_statuschange). friend computer takes over the evac ones too */
export function setAiEmotion(ai: Mob, emotion: string) {
  const state = AI_EMOTIONS[emotion];
  if (!state) return;
  for (const a of [...world.instancesOf(StatusDisplay)]) if (a.isType("/obj/machinery/status_display/ai") && a.z === ai.z) a.emotion = state;
  statusDisplays.friend = emotion === "Friend Computer";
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

registerType("/obj/machinery/status_display", StatusDisplay);
