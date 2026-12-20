// The medical beam gun (projectiles/guns/misc/medbeam.dm): lock a healing beam onto someone and it keeps mending
// them while they're in range and line of sight. Lose sight and the beam drops; cross another medical beam and the
// two cancel out in a rather large explosion. Don't cross the streams. The exosuit version is mounted on a medical
// mech (mecha/medical_tools.ts)
import { Gun } from "./weapons";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { addFingerprint } from "../forensics";
import { FeedbackType, SSblackbox } from "../blackbox";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { beam, type Beam } from "../effects/beam";
import { explosion } from "../explosion";
import { SSobj } from "../../controllers/subsystems";

/** getline(): the turfs between two points */
function line(a: Turf, b: Turf): Turf[] {
  const out: Turf[] = [];
  let x = a.x, y = a.y;
  const dx = Math.abs(b.x - x), dy = Math.abs(b.y - y), sx = x < b.x ? 1 : -1, sy = y < b.y ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    const t = world.turfAt(x, y, a.z);
    if (t) out.push(t);
    if (x === b.x && y === b.y) break;
    const e2 = err * 2;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
  return out;
}

export class MedBeam extends Gun {
  override type = "/obj/item/gun/medbeam";
  currentTarget: Living | null = null;
  lastCheck = 0;
  checkDelay = 1000;
  maxRange = 8;
  active = false;
  currentBeam: Beam | null = null;
  /** The exosuit's: owned by the mech's equipment, which drives it */
  mounted = false;
  /** The beam's origin (the holder, or the mech) */
  source(): Atom | null {
    if (this.mounted) return (this.loc?.loc as Atom | null) ?? this.loc;
    return this.loc instanceof Living ? this.loc : null;
  }
  override initialize() {
    super.initialize();
    this.mounted = this.isType("/obj/item/gun/medbeam/mech");
    if (!this.mounted) SSobj.processing.add(this);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.loseTarget();
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.loseTarget();
  }
  /** LoseTarget() */
  loseTarget() {
    if (this.active) {
      this.currentBeam?.end();
      this.currentBeam = null;
      this.active = false;
    }
    this.currentTarget = null;
  }
  /** The beam locks onto someone */
  fireAt(target: Atom) {
    if (this.currentTarget) this.loseTarget();
    if (!(target instanceof Living)) return;
    const src = this.source();
    if (!src) return;
    this.currentTarget = target;
    this.active = true;
    this.currentBeam = beam(src, target, "medbeam", "icons/effects/beam", 600000, this.maxRange + 2, "/obj/effect/ebeam/medical");
  }
  override processFire(target: Atom, user: Mob) {
    if (user instanceof Living) addFingerprint(this, user);
    this.fireAt(target);
    SSblackbox.recordFeedback(FeedbackType.Tally, "gun_fired", 1, this.type);
  }
  process() {
    const src = this.source();
    if (!this.mounted && !(src instanceof Living)) return this.loseTarget(), undefined;
    const t = this.currentTarget;
    if (!t || !src) return this.loseTarget(), undefined;
    if (world.time <= this.lastCheck + this.checkDelay) return undefined;
    this.lastCheck = world.time;
    const d = Math.max(Math.abs(src.x - t.x), Math.abs(src.y - t.y));
    if (d > this.maxRange || src.z !== t.z || !this.losCheck(src, t)) {
      this.loseTarget();
      if (src instanceof Living) src.toChat("<span class='warning'>You lose control of the beam!</span>");
      return undefined;
    }
    this.onBeamTick(t);
    return undefined;
  }
  /** los_check(): nothing solid in the way, and no other medical beam crossing ours */
  losCheck(src: Atom, target: Atom) {
    const from = src.getTurf();
    const to = target.getTurf();
    if (!from || !to) return false;
    for (const t of line(from, to)) {
      if (this.mounted && t === from) continue; // mechs are dense
      if (t.density) return false;
      for (const a of t.contents) {
        if (a === src || a === target) continue;
        if (a.density && !a.isType("/obj/structure/table") && !a.isType("/obj/structure/window") && !a.isType("/obj/structure/grille") && !(a as Atom & { isMob?(): boolean }).isMob?.()) return false;
        const seg = a as Atom & { owner?: Beam | null };
        if (a.isType("/obj/effect/ebeam/medical") && seg.owner && seg.owner !== this.currentBeam && seg.owner.origin !== this.currentBeam?.origin) {
          explosion(t, 0, 3, 5, 8);
          return false;
        }
      }
    }
    return true;
  }
  /** on_beam_tick() */
  onBeamTick(t: Living) {
    if (t.health !== t.maxHealth) world.spawn("/obj/effect/temp_visual/heal", t.getTurf(), { color: "#80F5FF" });
    t.adjustBruteLoss(-4);
    t.adjustFireLoss(-4);
    t.adjustToxLoss(-1);
    t.adjustOxyLoss(-1);
  }
  override destroy() {
    SSobj.processing.delete(this);
    this.loseTarget();
    super.destroy();
  }
}

registerType("/obj/item/gun/medbeam", MedBeam);
