// Trails that follow a moving thing. Ported from the trail_follow part of
// game/objects/effects/effect_system/effects_other.dm.
//
// Attached to something with setUp() and started, the system drops an effect on the turf the holder just left,
// flicking it to its fade state and deleting it shortly after: the jetpack's and thrusters' ion trails (only drawn
// without gravity), the flight pack's (always, and driven by the pack itself) and steam.
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { globalProc } from "../../engine/datum";
import { SSfastprocess } from "../../controllers/subsystems";
import { hasGravity } from "../power/gravity";

/** /datum/effect_system/trail_follow */
export class TrailFollow {
  protected effectType = "/obj/effect/particle_effect/steam";
  holder: Atom | null = null;
  oldposition: Turf | null = null;
  active = false;
  destroyed = false;
  autoProcess = true;
  qdelInTime = 1000;
  fadetype = "ion_fade";
  fade = true;
  nogravRequired = false;
  /** set_up() */
  setUp(atom: Atom) {
    this.holder = atom;
    this.oldposition = atom.getTurf();
  }
  destroy() {
    this.destroyed = true;
    this.oldposition = null;
    this.stop();
  }
  /** stop() */
  stop() {
    this.oldposition = null;
    SSfastprocess.processing.delete(this);
    this.active = false;
    return true;
  }
  /** start() */
  start() {
    this.oldposition = this.holder?.getTurf() ?? null;
    if (!this.checkConditions()) return false;
    if (this.autoProcess) SSfastprocess.processing.add(this);
    this.active = true;
    return true;
  }
  process() {
    this.generateEffect();
  }
  /** generate_effect(): something on the turf just left, unless gravity is required to be missing and isn't */
  generateEffect() {
    if (!this.checkConditions()) return this.stop();
    const here = this.holder?.getTurf() ?? null;
    const old = this.oldposition;
    if (old && old !== here && (!hasGravity(old) || !this.nogravRequired)) {
      const E = world.spawn(this.effectType, old);
      this.setDir(E);
      if (this.fade) {
        E.flick(this.fadetype);
        E.iconState = "";
      }
      if (this.qdelInTime) globalProc.addTimer(() => E.qdel(), this.qdelInTime);
    }
    this.oldposition = here;
    return undefined;
  }
  /** check_conditions() */
  checkConditions() {
    return !!this.holder?.getTurf();
  }
  /** set_dir() */
  setDir(I: Atom) {
    if (this.holder) I.dir = this.holder.dir;
  }
}

/** /datum/effect_system/trail_follow/ion */
export class IonTrail extends TrailFollow {
  protected override effectType = "/obj/effect/particle_effect/ion_trails";
  override nogravRequired = true;
  override qdelInTime = 2000;
}

/** /datum/effect_system/trail_follow/ion/flight: drawn by the flight pack, facing the way its wearer does */
export class FlightIonTrail extends IonTrail {
  protected override effectType = "/obj/effect/particle_effect/ion_trails/flight";
  override fadetype = "ion_fade_flight";
  override nogravRequired = false;
  override autoProcess = false;
  override setDir(I: Atom) {
    const F = this.holder as (Atom & { wearer?: Atom | null }) | null;
    if (F?.isType("/obj/item/flightpack") && F.wearer?.isType("/mob/living/carbon/human")) I.dir = F.wearer.dir;
  }
}
