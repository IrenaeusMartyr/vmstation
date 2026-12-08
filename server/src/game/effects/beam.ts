// Beams. Ported from datums/beam.dm: a line of rotated segments drawn from one atom to another, redrawn when either
// end moves and broken off when they get too far apart, change z-level, or the time runs out. Venus human trap
// vines, lightning, the medical beam and friends are all one of these
import { Datum, TimerFlag, deltimer, type TimerId } from "../../engine/datum";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { Effect } from "./effects";

/** /obj/effect/ebeam: one 32-pixel piece of a beam. Clicks go straight through it */
export class BeamSegment extends Effect {
  override type = "/obj/effect/ebeam";
  owner: Beam | null = null;
  override initialize() {
    super.initialize();
    this.mouseOpacity = 0;
    this.layer = 4.5;
  }
}

export class Beam extends Datum {
  override type = "/datum/beam";
  elements: BeamSegment[] = [];
  finished = false;
  private originOld: Atom | null;
  private targetOld: Atom | null;
  /** timing_id: the next recalculation */
  private timingId: TimerId | null = null;
  constructor(
    public origin: Atom,
    public target: Atom,
    public icon = "icons/effects/beam.dmi",
    public iconState = "b_beam",
    time = 50,
    public maxDistance = 10,
    public segmentType = "/obj/effect/ebeam",
    public sleepTime = 3,
  ) {
    super();
    this.originOld = origin.getTurf();
    this.targetOld = target.getTurf();
    if (Number.isFinite(time)) this.addTimer(() => this.end(), time);
  }
  start() {
    this.draw();
    this.schedule();
  }
  /** recalculate_in() */
  private schedule() {
    if (this.finished || this.sleepTime == null) return;
    deltimer(this.timingId);
    this.timingId = this.addTimer(() => this.recalculate(), this.sleepTime, TimerFlag.Stoppable);
  }
  /** recalculate(): redraw if an end moved, give up if they're out of reach */
  recalculate() {
    const o = this.origin;
    const t = this.target;
    if (this.finished) return;
    if (o.destroyed || t.destroyed || o.z !== t.z || !o.z || Math.max(Math.abs(o.x - t.x), Math.abs(o.y - t.y)) >= this.maxDistance) return this.end();
    const ot = o.getTurf();
    const tt = t.getTurf();
    if (ot !== this.originOld || tt !== this.targetOld) {
      this.originOld = ot;
      this.targetOld = tt;
      this.reset();
      this.draw();
    }
    this.schedule();
  }
  /** End(): finished, and deleted */
  end() {
    this.finished = true;
    this.qdel();
  }
  override destroy() {
    this.reset();
    super.destroy();
  }
  reset() {
    for (const s of this.elements) if (!s.destroyed) s.qdel();
    this.elements = [];
  }
  /** Draw(): one segment per 32 pixels along the line, each turned to face the target */
  draw() {
    const o = this.origin;
    const t = this.target;
    const start = o.getTurf();
    if (!start) return;
    const dx = 32 * t.x + (t.pixelX ?? 0) - (32 * o.x + (o.pixelX ?? 0));
    const dy = 32 * t.y + (t.pixelY ?? 0) - (32 * o.y + (o.pixelY ?? 0));
    // BYOND angles: 0 is north, clockwise
    const angle = Math.round((Math.atan2(dx, dy) * 180) / Math.PI);
    const rad = (angle * Math.PI) / 180;
    const length = Math.round(Math.hypot(dx, dy));
    for (let n = 0; n < length && !this.finished; n += 32) {
      let px = dx === 0 ? 0 : Math.round(Math.sin(rad) + (32 * Math.sin(rad) * (n + 16)) / 32);
      let py = dy === 0 ? 0 : Math.round(Math.cos(rad) + (32 * Math.cos(rad) * (n + 16)) / 32);
      // Whole tiles of offset move the segment itself, so the beam stays one continuous line
      let x = start.x;
      let y = start.y;
      if (Math.abs(px) > 32) {
        const a = px > 0 ? Math.floor(px / 32) : Math.ceil(px / 32);
        x += a;
        px %= 32;
      }
      if (Math.abs(py) > 32) {
        const a = py > 0 ? Math.floor(py / 32) : Math.ceil(py / 32);
        y += a;
        py %= 32;
      }
      const turf = world.turfAt(x, y, start.z) ?? start;
      const seg = world.spawn<BeamSegment>(this.segmentType, turf);
      seg.owner = this;
      seg.icon = this.icon;
      seg.iconState = this.iconState;
      seg.turn = angle;
      seg.pixelX = px;
      seg.pixelY = py;
      this.elements.push(seg);
    }
  }
}

/** Atom/Beam(): draw a beam from `origin` to `target` */
export function beam(origin: Atom, target: Atom, iconState = "b_beam", icon = "icons/effects/beam.dmi", time = 50, maxDistance = 10, segmentType = "/obj/effect/ebeam", sleepTime = 3): Beam {
  const b = new Beam(origin, target, icon, iconState, time, maxDistance, segmentType, sleepTime);
  b.start();
  return b;
}

registerType("/obj/effect/ebeam", BeamSegment);
