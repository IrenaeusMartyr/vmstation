// The wet floor component (datums/components/wet_floor.dm) and SSwet_floors (controllers/subsystem/processing/
// wet_floors.dm): an open turf holds a time left for each kind of wet it has. The strongest kind decides the overlay
// and how slippery the floor is; every second the times run down by how warm the air is, water freezes into ice at
// or below 0C, ice melts back into water above it, and the floor dries when nothing is left.
import type { Overlay } from "@vmstation/shared";
import { ProcessingSubsystem, Master } from "../../controllers/master";
import { world } from "../../engine/world";
import { FROZEN, Obj } from "../../engine/obj";
import type { Living } from "../mobs/living";
import type { OpenTurf } from "./turfs";
import { makeSlippery, removeSlippery, NO_SLIP_WHEN_WALKING, SLIDE, GALOSHES_DONT_HELP, SLIDE_ICE, SLIP_WHEN_CRAWLING } from "../components/slippery";

const T0C = 273.15;

/** TURF_DRY and the TURF_WET_* flags */
export enum TurfWet {
  Dry = 0,
  Water = 1 << 0,
  Permafrost = 1 << 1,
  Ice = 1 << 2,
  Lube = 1 << 3,
  Superlube = 1 << 4,
}
/** ALL */
export const WET_ALL = 0xffffff;
/** MAXIMUM_WET_TIME: five minutes, in milliseconds */
export const MAXIMUM_WET_TIME = 300000;

const ALLOWED_TYPES = [TurfWet.Water, TurfWet.Lube, TurfWet.Ice, TurfWet.Permafrost, TurfWet.Superlube];

const permafrostOverlay: Overlay = { icon: "icons/effects/water", state: "ice_floor", layer: 0.5 };
const iceOverlay: Overlay = { icon: "icons/turf/overlays", state: "snowfloor", layer: 0.5 };
const waterOverlay: Overlay = { icon: "icons/effects/water", state: "wet_floor_static", layer: 0.5 };
const genericTurfOverlay: Overlay = { icon: "icons/effects/water", state: "wet_static", layer: 0.5 };

/** SSwet_floors */
class WetFloorsSubsystem extends ProcessingSubsystem {
  readonly temperatureCoeff = 2;
  /** 1.5 SECONDS */
  readonly timeRatio = 15;
  constructor() {
    // FIRE_PRIORITY_WET_FLOORS
    super("wet_floors", 1000, 20);
  }
}
export const SSwetFloors = Master.add(new WetFloorsSubsystem());

/** /datum/component/wet_floor */
export class WetFloor {
  highestStrength = TurfWet.Dry;
  private lubeFlags = 0;
  /** In milliseconds, keyed by the kind of wet */
  private readonly timeLeft = new Map<TurfWet, number>();
  currentOverlay: Overlay | null = null;
  private permanent = false;
  private lastProcess = 0;
  private gone = false;

  constructor(readonly parent: OpenTurf, strength: TurfWet, durationMinimum: number, durationAdd: number, durationMaximum: number, permanent = false) {
    parent.wetFloor = this;
    this.addWet(strength, durationMinimum, durationAdd, durationMaximum);
    this.permanent = permanent;
    if (!this.permanent) SSwetFloors.processing.add(this);
    // GC after initialization
    parent.addTimer(() => this.gc(), 100);
    this.lastProcess = world.time;
  }

  get destroyed() {
    return this.gone || this.parent.destroyed;
  }

  qdel() {
    if (this.gone) return;
    this.gone = true;
    SSwetFloors.processing.delete(this);
    removeSlippery(this.parent);
    if (this.parent.wetFloor === this) this.parent.wetFloor = null;
    this.currentOverlay = null;
    this.parent.updateIcon();
  }

  private updateOverlay() {
    let intended: Overlay;
    if (!this.parent.isType("/turf/open/floor")) intended = genericTurfOverlay;
    else
      switch (this.highestStrength) {
        case TurfWet.Permafrost:
          intended = permafrostOverlay;
          break;
        case TurfWet.Ice:
          intended = iceOverlay;
          break;
        default:
          intended = waterOverlay;
      }
    if (this.currentOverlay !== intended) {
      this.currentOverlay = intended;
      this.parent.updateIcon();
    }
  }

  /** AfterSlip() */
  private afterSlip(L: Living) {
    if (this.highestStrength === TurfWet.Lube) L.confused = Math.max(L.confused, 8);
  }

  private updateFlags() {
    let intensity: number;
    this.lubeFlags = 0;
    switch (this.highestStrength) {
      case TurfWet.Water:
        intensity = 60;
        this.lubeFlags = NO_SLIP_WHEN_WALKING;
        break;
      case TurfWet.Lube:
        intensity = 80;
        this.lubeFlags = SLIDE | GALOSHES_DONT_HELP;
        break;
      case TurfWet.Ice:
        intensity = 120;
        this.lubeFlags = SLIDE | GALOSHES_DONT_HELP;
        break;
      case TurfWet.Permafrost:
        intensity = 120;
        this.lubeFlags = SLIDE_ICE | GALOSHES_DONT_HELP;
        break;
      case TurfWet.Superlube:
        intensity = 120;
        this.lubeFlags = SLIDE | GALOSHES_DONT_HELP | SLIP_WHEN_CRAWLING;
        break;
      default:
        removeSlippery(this.parent);
        return;
    }
    makeSlippery(this.parent, intensity, this.lubeFlags, (m) => this.afterSlip(m as Living));
  }

  /** dry(): the kinds up to this strength lose this much time */
  dry(strength: number = TurfWet.Water, immediate = false, durationDecrease = Infinity) {
    for (const [i, left] of this.timeLeft) if (i <= strength) this.timeLeft.set(i, Math.max(0, left - durationDecrease));
    if (immediate) this.check();
  }

  private maxTimeLeft() {
    let m = 0;
    for (const left of this.timeLeft.values()) m = Math.max(m, left);
    return m;
  }

  process() {
    const T = this.parent;
    const diff = world.time - this.lastProcess;
    let decrease = 0;
    const t = T.getTemperature();
    if (t <= T0C) this.addWet(TurfWet.Ice, this.maxTimeLeft()); // Water freezes into ice!
    else if (t <= T0C + 100) decrease = ((T.getTemperature() - T0C) / SSwetFloors.temperatureCoeff) * (diff / SSwetFloors.timeRatio);
    else decrease = Infinity;
    decrease = Math.max(0, decrease);
    if ((this.isWet() & TurfWet.Ice) !== 0 && t > T0C) {
      // Ice melts into water!
      for (const O of T.contents) if (O instanceof Obj && O.objFlags & FROZEN) O.makeUnfrozen();
      this.addWet(TurfWet.Water, this.maxTimeLeft());
      this.dry(TurfWet.Ice);
    }
    this.dry(WET_ALL, false, decrease);
    this.check();
    this.lastProcess = world.time;
  }

  private updateStrength() {
    // Not bitflag.
    this.highestStrength = TurfWet.Dry;
    for (const i of this.timeLeft.keys()) this.highestStrength = Math.max(this.highestStrength, i);
  }

  /** is_wet(): the kinds of wet it has */
  isWet() {
    let flags = 0;
    for (const i of this.timeLeft.keys()) flags |= i;
    return flags;
  }

  /** add_wet() */
  addWet(type: number, durationMinimum = 0, durationAdd = 0, durationMaximum = MAXIMUM_WET_TIME, permanent = false) {
    if (durationMinimum <= 0 || !type) return false;
    let added: boolean | number;
    if (ALLOWED_TYPES.includes(type)) return this.doAddWet(type, durationMinimum, durationAdd, durationMaximum);
    added = 0;
    for (const i of ALLOWED_TYPES) {
      if (!(type & i)) continue;
      added |= Number(this.doAddWet(i, durationMinimum, durationAdd, durationMaximum));
    }
    if (permanent) {
      this.permanent = true;
      SSwetFloors.processing.delete(this);
    }
    return added;
  }

  private doAddWet(type: TurfWet, durationMinimum: number, durationAdd: number, durationMaximum: number) {
    const had = this.timeLeft.get(type);
    const time = had ? Math.min(Math.max(had + durationAdd, durationMinimum), durationMaximum) : Math.min(durationMinimum, durationMaximum);
    this.timeLeft.set(type, time);
    this.check(true);
    return true;
  }

  private gc() {
    if (this.timeLeft.size) return false;
    this.qdel();
    return true;
  }

  private check(forceUpdate = false) {
    let changed = false;
    for (const [i, left] of this.timeLeft)
      if (left <= 0) {
        this.timeLeft.delete(i);
        changed = true;
      }
    if (changed || forceUpdate) {
      this.updateStrength();
      this.updateOverlay();
      this.updateFlags();
      this.gc();
    }
  }
}
