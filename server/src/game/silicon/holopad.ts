// holopads. The AI clicks one and appears there as a hologram that follows its camera eye around the pad's
// range (hopping to the next pad if there's one). People near the pad can talk to it, and it talks back.
// Anyone can stand at a pad and request the AI, or call another pad: whoever answers sees your hologram and you
// steer it around their pad. Ported from machinery/hologram.dm + datums/holocall.dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Effect } from "../effects/effects";
import { AI } from "../mobs/silicon";
import { hearSay } from "../speech";
import { registerUI, openUI, updateUIs, type UIHost } from "../ui";
import type { Overlay } from "@vmstation/shared";
import { addVerb } from "../verbs";
import { log, LogCategory } from "../../log";
import { ChatType } from "@vmstation/shared";

const HOLO_RANGE = 5;

const HOLOPAD_MAX_DIAL_TIME = 200;

export class Hologram extends Effect {
  override type = "/obj/effect/overlay/holo_pad_hologram";
  ai: AI | null = null;
  call: Holocall | null = null;
  copied: Overlay[] = [];
  override buildOverlays() {
    return this.copied;
  }
}

/** One pad ringing others. Original datum/holocall */
export interface Holocall {
  user: Mob;
  from: Holopad;
  dialed: Holopad[];
  to: Holopad | null;
  holo: Hologram | null;
  start: number;
}
export const holocalls = new Set<Holocall>();
const areaName = (a: Atom) => a.getTurf()?.area?.name ?? "Unknown";
export function callOf(m: Mob) {
  for (const c of holocalls) if (c.user === m) return c;
  return null;
}

export function endCall(c: Holocall, graceful = true) {
  if (!holocalls.has(c)) return;
  holocalls.delete(c);
  if (graceful && c.to) c.to.say(`${c.user.name} disconnected.`);
  c.holo?.qdel();
  if (c.user.eye === c.holo) c.user.eye = null;
  c.from.outgoing = null;
  for (const p of [c.from, ...c.dialed]) {
    p.updateIcon();
    updateUIs(p);
  }
}

export class Holopad extends Machinery implements UIHost {
  override type = "/obj/machinery/holopad";
  hologram: Hologram | null = null;
  lastRequest = 0;
  outgoing: Holocall | null = null;
  uiKind = "holopad";
  uiSize: [number, number] = [340, 360];
  incoming() {
    return [...holocalls].filter((c) => c.dialed.includes(this) && !c.to);
  }
  connected() {
    return [...holocalls].filter((c) => c.to === this);
  }
  inRange(a: Atom) {
    return a.z === this.z && Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y)) <= HOLO_RANGE;
  }
  override updateIconState() {
    if (this.stat & (NOPOWER | BROKEN)) return void (this.iconState = "holopad0");
    this.iconState = this.incoming().length ? "holopad_ringing" : this.hologram || this.connected().length || this.outgoing ? "holopad1" : "holopad0";
  }
  /** AIAltClick(): hangup_all_calls() */
  override aiAltClick(_user: Mob) {
    for (const c of [...holocalls]) if (c.from === this || c.to === this || c.dialed.includes(this)) endCall(c, c.from === this);
  }

  override attackAI(user: Mob) {
    if (!(user instanceof AI)) return false;
    if (this.hologram?.ai === user) {
      this.clear();
      return true;
    }
    if (this.stat & (NOPOWER | BROKEN)) return user.toChat("<span class='warning'>The holopad is unpowered.</span>"), true;
    if (this.hologram) return user.toChat("<span class='warning'>The holopad is already in use.</span>"), true;
    for (const h of activePads()) if (h.hologram?.ai === user) h.clear();
    this.project(user);
    return true;
  }
  project(ai: AI) {
    const t = this.getTurf();
    if (!t) return;
    const holo = world.spawn<Hologram>("/obj/effect/overlay/holo_pad_hologram", t);
    holo.ai = ai;
    holo.name = ai.name;
    // The AI's chosen hologram (ai_hologram_change)
    holo.icon = ai.holoIcon.icon;
    holo.iconState = ai.holoIcon.state;
    holo.copied = ai.holoIcon.overlays ?? [];
    ai.current = this;
    holo.alpha = 170;
    holo.color = "#7fbfff";
    holo.lightRange = 2;
    holo.lightColor = "#7fbfff";
    holo.density = false;
    this.hologram = holo;
    if (ai.aiEye && !this.inRange(ai.aiEye)) ai.aiEye.forceMove(t);
    this.updateIcon();
  }
  clear() {
    const ai = this.hologram?.ai;
    if (ai && ai.current === this) ai.current = null;
    this.hologram?.qdel();
    this.hologram = null;
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  uiData(user: Mob) {
    const others = [...world.instancesOf(Holopad)].filter((a) => a !== this && !(a.stat & (NOPOWER | BROKEN)));
    return {
      onPad: user.loc === this.loc,
      calling: this.outgoing ? { to: this.outgoing.to ? areaName(this.outgoing.to) : null } : null,
      areas: [...new Set(others.map(areaName))].sort(),
      incoming: this.incoming().map((c) => ({ id: c.from.id, from: areaName(c.from) })),
      connected: this.connected().map((c) => ({ id: c.from.id, user: c.user.name })),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    switch (action) {
      case "requestai":
        this.requestAI(user);
        return false;
      case "call": {
        if (user.loc !== this.loc) return user.toChat("<span class='warning'>You need to stand on the holopad to make a call.</span>"), false;
        if (this.outgoing || callOf(user)) return false;
        const area = String(params.area);
        const pads = [...world.instancesOf(Holopad)].filter((a) => a !== this && areaName(a) === area);
        this.dial(user, pads);
        return true;
      }
      case "answer": {
        const c = this.incoming().find((x) => x.from.id === Number(params.id));
        if (!c || user.isType("/mob/living/silicon/ai")) return false; // No metagaming the AI sat
        this.answer(c);
        return true;
      }
      case "hangup": {
        const c = params.id !== undefined ? [...holocalls].find((x) => x.from.id === Number(params.id) && (x.to === this || x.dialed.includes(this))) : this.outgoing;
        if (!c) return false;
        if (c.from === this) endCall(c);
        else if (c.to === this) {
          c.from.say(`${areaName(this)} holopad disconnected.`);
          endCall(c, false);
        } else {
          c.dialed = c.dialed.filter((p) => p !== this);
          if (!c.dialed.length) {
            c.from.say("Call rejected.");
            endCall(c, false);
          }
          this.updateIcon();
        }
        return true;
      }
    }
    return false;
  }
  dial(user: Mob, pads: Holopad[]) {
    const dialed = pads.filter((p) => !p.destroyed && !(p.stat & (NOPOWER | BROKEN)));
    if (!dialed.length) return this.say("Connection failure.");
    const c: Holocall = { user, from: this, dialed, to: null, holo: null, start: world.time };
    holocalls.add(c);
    this.outgoing = c;
    for (const p of dialed) {
      p.say("Incoming call.");
      p.playSound("sound/machines/twobeep.ogg", 100, false);
      p.updateIcon();
      updateUIs(p);
    }
    this.updateIcon();
    log(LogCategory.Game, `${user.ckey} started a holocall from ${areaName(this)} to ${areaName(dialed[0])}`);
  }
  answer(c: Holocall) {
    // Everyone else that got dialed stops ringing
    c.to = this;
    c.dialed = [this];
    for (const p of [...world.instancesOf(Holopad)]) p.updateIcon();
    const t = this.getTurf();
    if (!t) return endCall(c, false);
    const holo = world.spawn<Hologram>("/obj/effect/overlay/holo_pad_hologram", t);
    const ap = c.user.appearance() as unknown as { icon: string; state: string; overlays?: Overlay[] };
    holo.name = c.user.name;
    holo.icon = ap.icon;
    holo.iconState = ap.state;
    holo.copied = (ap.overlays ?? []).map((o) => ({ ...o }));
    holo.alpha = 140;
    holo.color = "#77abff";
    holo.lightRange = 2;
    holo.lightColor = "#77abff";
    holo.density = false;
    holo.call = c;
    holo.dir = c.user.dir;
    holo.updateIcon();
    c.holo = holo;
    c.user.eye = holo;
    c.user.toChat("<span class='notice'>Call connected. Walk to move your hologram, or use <b>End Holocall</b> to hang up.</span>");
  }
  /** Original Check(): caller still standing on the pad, awake, pad still powered, someone picked up in time */
  checkCalls() {
    const c = this.outgoing;
    if (!c) return;
    const ok = !c.user.destroyed && !c.user.incapacitated() && c.user.loc === this.loc && !(this.stat & (NOPOWER | BROKEN)) && (!c.to || !(c.to.stat & (NOPOWER | BROKEN)));
    if (!ok) {
      if (c.to && c.to.stat & (NOPOWER | BROKEN)) this.say("Connection failure.");
      return endCall(c);
    }
    if (!c.to && world.time >= c.start + HOLOPAD_MAX_DIAL_TIME) {
      this.say("No answer received.");
      endCall(c, false);
    }
  }
  requestAI(user: Mob) {
    if (Date.now() < this.lastRequest + 30_000) return user.toChat("<span class='warning'>A request for AI presence was already sent recently.</span>"), true;
    this.lastRequest = Date.now();
    user.toChat("<span class='info'>You requested an AI's presence.</span>");
    const area = this.getTurf()?.area?.name ?? "somewhere";
    for (const m of world.mobs) if (m instanceof AI && m.stat === Stat.Conscious) {
      m.toChat(`<span class='info'>Your presence is requested at <a href='#' data-action='ui' data-ui='holopad' data-act='go' data-pad='${this.id}'>${escapeHtml(area)}</a>.</span>`, ChatType.Info);
      m.playSound("sound/machines/twobeep.ogg", 50, false);
    }
    return true;
  }
  override process(seconds: number) {
    super.process(seconds);
    this.checkCalls();
    const h = this.hologram;
    if (!h) return undefined;
    const ai = h.ai;
    if (!ai || ai.destroyed || ai.stat !== Stat.Conscious || this.stat & (NOPOWER | BROKEN) || ai.controlDisabled) {
      this.clear();
      return undefined;
    }
    const eye = ai.aiEye;
    if (!eye) return undefined;
    if (this.inRange(eye)) {
      const t = eye.getTurf();
      if (t && h.getTurf() !== t) {
        h.dir = eye.dir;
        h.forceMove(t);
      }
      return undefined;
    }
    // Walked off the edge: hop to another pad if there's a free one nearby
    const next = [...world.instancesOf(Holopad)].find((a) => a !== this && !a.hologram && !(a.stat & (NOPOWER | BROKEN)) && a.inRange(eye));
    this.clear();
    if (next) next.project(ai);
    return undefined;
  }
}
const activePads = () => [...world.instancesOf(Holopad)].filter((a) => !!a.hologram);

// People talking near an active pad: the AI hears it. The AI talking: comes out of the hologram too
world.events.on("hear", (speaker: Atom, text: string, language: string, mode: "say" | "whisper") => {
  for (const c of holocalls) {
    if (!c.to || !c.holo) continue;
    // The caller's voice comes out of their hologram, and the room at the other end talks back
    if (speaker === c.user) hearSay(c.holo, text, language, mode, 7);
    else if (speaker !== c.holo && mode !== "whisper" && c.to.inRange(speaker)) c.user.toChat(`<span class='game say'><span class='name'>${escapeHtml(speaker.name)}</span> <span class='message'>says, "${escapeHtml(text)}"</span> <span class='dim'>(holocall)</span></span>`, ChatType.Say);
  }
  for (const pad of activePads()) {
    const holo = pad.hologram!;
    const ai = holo.ai;
    if (!ai) continue;
    if (speaker === ai) {
      hearSay(holo, text, language, mode, 7);
      continue;
    }
    if (speaker === holo || !pad.inRange(speaker) || mode === "whisper") continue;
    ai.toChat(`<span class='game say'><span class='name'>${escapeHtml(speaker.name)}</span> <span class='message'>says, "${escapeHtml(text)}"</span> <span class='dim'>(holopad)</span></span>`, ChatType.Say);
  }
});
// While connected, walking steers the hologram around the far pad instead of your body
world.events.on("preMove", (mob: Mob, dir: number, pre: { blocked: boolean }) => {
  const c = callOf(mob);
  if (!c?.to || !c.holo) return;
  pre.blocked = true;
  const next = c.holo.getTurf()?.getStep(dir);
  c.holo.dir = dir;
  if (next && c.to.inRange(next) && !next.density) c.holo.forceMove(next);
});
addVerb({
  name: "endholocall",
  label: "End Holocall",
  category: "IC",
  available: (p) => !!p.mob && !!callOf(p.mob),
  run: (p) => {
    const c = p.mob && callOf(p.mob);
    if (c) endCall(c);
  },
});
registerUI("holopad", (p, action, params) => {
  const ai = p.mob;
  const pad = world.get(Number(params.pad));
  if (action !== "go" || !(ai instanceof AI) || !(pad instanceof Holopad)) return;
  if (ai.aiEye) ai.aiEye.forceMove(pad.getTurf());
  pad.attackAI(ai);
});

registerType("/obj/machinery/holopad", Holopad);
registerType("/obj/effect/overlay/holo_pad_hologram", Hologram);

// holopad_talk(): the AI's words come out of the pad it's projecting from
world.events.on("holopadSpeech", (pad: Holopad, _ai: AI, message: string, language: string) => {
  hearSay(pad.hologram ?? pad, message, language, "say", 7);
});

