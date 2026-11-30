// holopads. the AI clicks one and appears there as a hologram that follows its camera eye around the pad's
// range (hopping to the next pad if theres one). people near the pad can talk to it, and it talks back.
// anyone can stand at a pad and request the AI. ported (simplified, no pad-to-pad holocalls yet) from machinery/hologram.dm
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
import { registerUI } from "../ui";
import { ChatType } from "@vmstation/shared";

const HOLO_RANGE = 5;

export class Hologram extends Effect {
  override type = "/obj/effect/overlay/holo_pad_hologram";
  ai: AI | null = null;
}

export class Holopad extends Machinery {
  override type = "/obj/machinery/holopad";
  hologram: Hologram | null = null;
  lastRequest = 0;
  inRange(a: Atom) {
    return a.z === this.z && Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y)) <= HOLO_RANGE;
  }
  override updateIconState() {
    this.iconState = this.stat & (NOPOWER | BROKEN) ? "holopad0" : this.hologram ? "holopad1" : "holopad0";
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
    holo.icon = "icons/mob/ai";
    holo.iconState = "default";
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
    this.hologram?.qdel();
    this.hologram = null;
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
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
    // walked off the edge: hop to another pad if theres a free one nearby
    const next = [...world.atoms.values()].find((a): a is Holopad => a instanceof Holopad && a !== this && !a.hologram && !(a.stat & (NOPOWER | BROKEN)) && a.inRange(eye));
    this.clear();
    if (next) next.project(ai);
    return undefined;
  }
}
const activePads = () => [...world.atoms.values()].filter((a): a is Holopad => a instanceof Holopad && !!a.hologram);

// people talking near an active pad: the AI hears it. the AI talking: comes out of the hologram too
world.events.on("hear", (speaker: Atom, text: string, language: string, mode: "say" | "whisper") => {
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
registerUI("holopad", (p, action, params) => {
  const ai = p.mob;
  const pad = world.get(Number(params.pad));
  if (action !== "go" || !(ai instanceof AI) || !(pad instanceof Holopad)) return;
  if (ai.aiEye) ai.aiEye.forceMove(pad.getTurf());
  pad.attackAI(ai);
});

registerType("/obj/machinery/holopad", Holopad);
registerType("/obj/effect/overlay/holo_pad_hologram", Hologram);
