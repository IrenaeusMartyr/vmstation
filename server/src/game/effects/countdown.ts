// /obj/effect/countdown (game/objects/effects/countdown.dm): ghost-visible maptext that follows a thing around
// and shows a number from it. The supermatter shows its integrity, anomalies the seconds they have left
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Effect } from "./effects";
import { SSfastprocess } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";

/** INVISIBILITY_OBSERVER */
const INVISIBILITY_OBSERVER = 60;

export class Countdown extends Effect {
  override type = "/obj/effect/countdown";
  textSize = 3;
  textColor = "#ff0000";
  started = false;
  displayedText: string | null = null;
  attachedTo: Atom | null = null;
  /** get_value(): what to show, from the thing we're attached to */
  getValue: (a: Atom) => string | number | null = () => null;

  override initialize() {
    super.initialize();
    this.invisibility = INVISIBILITY_OBSERVER;
    this.anchored = true;
    this.mouseOpacity = 0;
    this.layer = 10;
  }
  attach(a: Atom) {
    this.attachedTo = a;
    const t = a.getTurf();
    if (t) this.forceMove(t);
  }
  start() {
    if (this.started) return;
    SSfastprocess.processing.add(this);
    this.started = true;
  }
  stop() {
    if (!this.started) return;
    this.maptext = null;
    SSfastprocess.processing.delete(this);
    this.started = false;
  }
  process() {
    const a = this.attachedTo;
    if (!a || a.destroyed) {
      this.qdel();
      return PROCESS_KILL;
    }
    const t = a.getTurf();
    if (t && this.loc !== t) this.forceMove(t);
    const v = this.getValue(a);
    const text = v === null || v === undefined || v === "" ? null : String(v);
    if (text === this.displayedText) return undefined;
    this.displayedText = text;
    // The client's maptext: plain text with a "#rrggbb|" colour prefix
    this.maptext = text ? `${this.textColor}|${text}` : null;
    return undefined;
  }
  override examine(user: Mob) {
    return [...super.examine(user), `This countdown is displaying: ${this.displayedText ?? ""}.`];
  }
  override exAct(_severity?: number) {}
  override qdel() {
    SSfastprocess.processing.delete(this);
    super.qdel();
  }
}

/** new /obj/effect/countdown/<kind>(attached) and start() */
export function startCountdown(attached: Atom, getValue: (a: Atom) => string | number | null, opts: { color?: string; size?: number; type?: string } = {}) {
  const t = attached.getTurf();
  if (!t) return null;
  const c = world.spawn<Countdown>(opts.type ?? "/obj/effect/countdown", t);
  c.getValue = getValue;
  if (opts.color) c.textColor = opts.color;
  if (opts.size) c.textSize = opts.size;
  c.attach(attached);
  c.start();
  return c;
}

registerType("/obj/effect/countdown", Countdown);
