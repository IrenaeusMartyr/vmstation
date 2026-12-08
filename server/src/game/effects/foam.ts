// Foam (game/objects/effects/effect_system/effects_foam.dm). Foam is like smoke, but slower, and mobs absorb its
// reagents through their exposed skin. A foam spread puts a puff of foam on its tile that spreads to the air-connected
// tiles around it on every fast-processing tick until its amount runs out. Each puff touches everything on its tile with
// a fraction of its reagents, and dissolves when its lifetime is spent. Metal foams leave foamed metal walls behind when
// they dissolve; smart foam only walls off area borders and fills exposed space; firefighting foam puts out fires and
// soaks up plasma; resin foam, from the atmospheric backpack, leaves a transparent resin that scrubs the air.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { PASSGLASS, type Movable } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { escapeHtml } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { SSfastprocess } from "../../controllers/subsystems";
import { Living } from "../mobs/living";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { Structure } from "../objects/structures";
import { makeSlippery } from "../slippery";
import { Hotspot, airUpdate, airUpdateTurf, moveUpdateAir } from "../atmos/air";
import type { GasMixture } from "../atmos/gas";
import { T20C } from "../atmos/gas";

/** The metal foam kinds, and the foamed metal each leaves behind */
export const ALUMINUM_FOAM = 1;
export const IRON_FOAM = 2;
export const RESIN_FOAM = 3;

const CARDINALS = [1, 2, 4, 8];
const DIR_OFFSETS: Record<number, [number, number]> = { 1: [0, 1], 2: [0, -1], 4: [1, 0], 8: [-1, 0] };
/** Foam does not spread onto these */
const BLACKLISTED_TURFS = ["/turf/open/space/transit", "/turf/open/chasm", "/turf/open/lava"];

type AirTurf = Turf & { air?: GasMixture | null };

/** /obj/effect/particle_effect/foam */
export class Foam extends Obj {
  override type = "/obj/effect/particle_effect/foam";
  override anchored = true;
  override density = false;
  amount = 3;
  metal = 0;
  lifetime = 40;
  reagentDivisor = 7;
  slipperyFoam = true;
  /** Limited by the size of the reagent holder anyway */
  reagents = new Reagents(1000, this);

  override initialize() {
    super.initialize();
    SSfastprocess.processing.add(this);
    this.playSound("sound/effects/bubbles2.ogg", 80, true, -3);
    if (this.slipperyFoam) makeSlippery(this, 100);
  }
  override destroy() {
    SSfastprocess.processing.delete(this);
    super.destroy();
  }

  /** kill_foam(): stop, leave the foamed metal behind if this is metal foam, and dissolve */
  killFoam() {
    SSfastprocess.processing.delete(this);
    const T = this.getTurf();
    if (T) {
      switch (this.metal) {
        case ALUMINUM_FOAM:
          world.spawn("/obj/structure/foamedmetal", T);
          break;
        case IRON_FOAM:
          world.spawn("/obj/structure/foamedmetal/iron", T);
          break;
        case RESIN_FOAM:
          world.spawn("/obj/structure/foamedmetal/resin", T);
          break;
      }
    }
    this.dissolve();
  }
  /** flick("[icon_state]-disolve") and QDEL_IN(src, 5) */
  protected dissolve() {
    this.flick(`${this.iconState}-disolve`);
    this.addTimer(() => this.qdel(), 5);
  }

  process() {
    this.lifetime--;
    if (this.lifetime < 1) {
      this.killFoam();
      return;
    }
    const fraction = 1 / this.initialReagentDivisor();
    const here = this.getTurf();
    if (!here) return;
    for (const O of [...here.contents]) {
      if (!(O instanceof Obj) || O === this || O.type === this.type) continue;
      // Hidden under the floor
      if ((here as Turf & { intact?: boolean }).intact && (O as Obj & { level?: number }).level === 1) continue;
      if (this.lifetime % this.reagentDivisor) this.reagents.reaction(O, ReagentMethod.Vapor, fraction);
    }
    let hit = 0;
    for (const L of [...here.contents]) if (L instanceof Living) hit += this.foamMob(L);
    // So the decrease from the mobs hit and the natural decrease don't add up
    if (hit) this.lifetime++;
    if (this.lifetime % this.reagentDivisor) this.reagents.reaction(here, ReagentMethod.Vapor, fraction);

    if (--this.amount < 0) return;
    this.spreadFoam();
  }

  protected initialReagentDivisor(): number {
    return initial<number>(this.type, "reagent_divisor") ?? 7;
  }

  /** foam_mob(): 1 if the mob was foamed (which costs the foam a tick of its lifetime) */
  foamMob(L: Living): number {
    if (this.lifetime < 1) return 0;
    if (!(L instanceof Living)) return 0;
    const fraction = 1 / this.initialReagentDivisor();
    if (this.lifetime % this.reagentDivisor) this.reagents.reaction(L, ReagentMethod.Vapor, fraction);
    this.lifetime--;
    return 1;
  }

  /** spread_foam(): a copy of this foam on every air-connected neighbour that has none yet */
  spreadFoam() {
    const tLoc = this.getTurf();
    if (!tLoc) return;
    for (const T of tLoc.atmosAdjacentTurfs ?? []) {
      // No spreading where there's already foam
      if (T.contents.some((c) => c instanceof Foam && !c.destroyed)) continue;
      if (BLACKLISTED_TURFS.some((p) => T.isType(p))) continue;
      for (const L of [...T.contents]) if (L instanceof Living) this.foamMob(L);
      const F = world.spawn<Foam>(this.type, T);
      F.amount = this.amount;
      this.reagents.copyTo(F.reagents, this.reagents.total);
      if (this.color) F.color = this.color;
      F.metal = this.metal;
    }
  }

  /** Foam dissolves when heated */
  override temperatureExpose(_air: GasMixture | null, exposedTemperature: number, _exposedVolume: number) {
    if (Math.random() * 100 < Math.max(0, exposedTemperature - 475)) this.killFoam();
  }
}

/** Firefighting foam: shorter lived and doesn't spread; puts out fires on its tile and soaks up plasma */
export class FirefightingFoam extends Foam {
  override type = "/obj/effect/particle_effect/foam/firefighting";
  override lifetime = 20;
  override amount = 0;
  override slipperyFoam = false;
  absorbedPlasma = 0;

  override process() {
    super.process();
    if (this.destroyed) return;
    const T = this.getTurf() as AirTurf | null;
    const hotspot = T?.contents.find((c) => c instanceof Hotspot && !c.destroyed);
    if (hotspot && T?.air) {
      hotspot.qdel();
      const G = T.air;
      // Absorb some plasma
      const plasAmt = Math.min(30, G.get("plasma"));
      G.set("plasma", G.get("plasma") - plasAmt);
      this.absorbedPlasma += plasAmt;
      if (G.temperature > T20C) G.temperature = Math.max(G.temperature / 2, T20C);
      G.garbageCollect();
      airUpdateTurf(T);
    }
  }
  override killFoam() {
    SSfastprocess.processing.delete(this);
    const T = this.getTurf();
    if (this.absorbedPlasma && T) {
      let P = T.contents.find((c) => c.type === "/obj/effect/decal/cleanable/plasma" && !c.destroyed) as (Atom & { reagents?: Reagents }) | undefined;
      P ??= world.spawn("/obj/effect/decal/cleanable/plasma", T) as Atom & { reagents?: Reagents };
      P.reagents ??= new Reagents(100, P);
      P.reagents.add("/datum/reagent/stable_plasma", this.absorbedPlasma);
    }
    this.dissolve();
  }
  override foamMob(L: Living): number {
    if (!(L instanceof Living)) return 0;
    L.adjustFireStacks(-2);
    L.extinguish();
    return 0;
  }
  override temperatureExpose() {}
}

/** Aluminium foam: leaves foamed metal walls behind */
export class MetalFoam extends Foam {
  override type = "/obj/effect/particle_effect/foam/metal";
  override metal = ALUMINUM_FOAM;
  override slipperyFoam = false;
  override initialize() {
    super.initialize();
    this.name = "aluminium foam";
    this.iconState = "mfoam";
  }
  /** Metal foam isn't dissolved by heat */
  override temperatureExpose() {}
}
export class IronFoam extends MetalFoam {
  override type = "/obj/effect/particle_effect/foam/metal/iron";
  override metal = IRON_FOAM;
  override initialize() {
    super.initialize();
    this.name = "iron foam";
  }
}
export class ResinFoam extends MetalFoam {
  override type = "/obj/effect/particle_effect/foam/metal/resin";
  override metal = RESIN_FOAM;
  override initialize() {
    super.initialize();
    this.name = "resin foam";
  }
}
/** /obj/effect/particle_effect/foam/metal/smart: named smart foam, otherwise aluminium foam */
export class MetalSmartFoam extends MetalFoam {
  override type = "/obj/effect/particle_effect/foam/metal/smart";
  override initialize() {
    super.initialize();
    this.name = "smart foam";
  }
}

/** Smart foam (what the smart foam reaction makes): adheres to area borders for walls and plugs exposed space */
export class SmartFoam extends Foam {
  override type = "/obj/effect/particle_effect/foam/smart";
  override killFoam() {
    SSfastprocess.processing.delete(this);
    if (this.metal) {
      let T = this.getTurf();
      if (T) {
        // Block up any exposed space
        if (T.isType("/turf/open/space")) T = T.changeTurf("/turf/open/floor/plating/foam");
        for (const direction of CARDINALS) {
          const [dx, dy] = DIR_OFFSETS[direction];
          const cardinal = world.turfAt(T.x + dx, T.y + dy, T.z);
          // At an area boundary, so block off this turf
          if (cardinal?.area !== T.area) {
            world.spawn("/obj/structure/foamedmetal", T);
            break;
          }
        }
      }
    }
    this.dissolve();
  }
}

/** Long-life foam */
export class LongLifeFoam extends Foam {
  override type = "/obj/effect/particle_effect/foam/long_life";
  override lifetime = 150;
}

// ---- the foam effect datum ----

/** /datum/effect_system/foam_spread and its subtypes */
export class FoamSpread {
  /** The size of the foam spread */
  amount = 10;
  location: Turf | null = null;
  metal = 0;
  chemholder = new Reagents(1000, null);
  constructor(public effectType = "/obj/effect/particle_effect/foam") {}

  /** set_up(amt, loca, carry): metal spreads also take the metal type */
  setUp(amt = 5, loca: Atom | null, carry: Reagents | null = null, metaltype?: number) {
    this.location = loca?.isTurf() ? (loca as Turf) : loca?.getTurf() ?? null;
    this.amount = Math.round(Math.sqrt(amt / 2));
    carry?.copyTo(this.chemholder, carry.total);
    if (metaltype !== undefined) this.metal = metaltype;
    return this;
  }

  start() {
    if (!this.location) return;
    const F = world.spawn<Foam>(this.effectType, this.location);
    const foamcolor = this.chemholder.mixColor();
    this.chemholder.copyTo(F.reagents, this.chemholder.total / this.amount);
    F.color = foamcolor;
    F.amount = this.amount;
    F.metal = this.metal;
  }
}
/** /datum/effect_system/foam_spread/metal */
export const metalFoamSpread = () => new FoamSpread("/obj/effect/particle_effect/foam/metal");
/** /datum/effect_system/foam_spread/metal/smart */
export const smartFoamSpread = () => new FoamSpread("/obj/effect/particle_effect/foam/smart");
/** /datum/effect_system/foam_spread/long */
export const longFoamSpread = () => new FoamSpread("/obj/effect/particle_effect/foam/long_life");

// ---- foamed metal ----

/** Foamed metal: formed by metal foams. Dense and opaque, but easy to break */
export class FoamedMetal extends Structure {
  override type = "/obj/structure/foamedmetal";
  override density = true;
  override anchored = true;

  override initialize() {
    super.initialize();
    airUpdate(this, true);
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    moveUpdateAir(this, oldLoc);
  }
  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  override playAttackSound() {
    this.playSound("sound/weapons/tap.ogg", 100, true);
  }
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    user.changeNextMove(8);
    user.doAttackAnimation(this, null, "punch");
    user.toChat(`<span class='warning'>You hit the ${escapeHtml(this.name)} but bounce off it!</span>`);
    this.playSound("sound/weapons/tap.ogg", 100, true);
    return true;
  }
  override canPass(_mover: Movable, _target: Turf, _from: Turf | null) {
    return !this.density;
  }
}
export class IronFoamedMetal extends FoamedMetal {
  override type = "/obj/structure/foamedmetal/iron";
}

/** ATMOS resin from the atmospheric backpack: transparent, seals the tile, and resets its air to something safe */
export class FoamedResin extends FoamedMetal {
  override type = "/obj/structure/foamedmetal/resin";
  override initialize() {
    super.initialize();
    const O = this.loc as AirTurf | null;
    if (!O?.isTurf() || O.density) return;
    // ClearWet()
    const W = O as Turf & { wetness?: number; wetUntil?: number };
    if (W.wetness) {
      W.wetness = 0;
      W.wetUntil = 0;
      O.updateIcon();
    }
    if (O.air) {
      const G = O.air;
      G.temperature = 293.15;
      for (const H of [...O.contents]) if (H instanceof Hotspot) H.qdel();
      for (const I of Object.keys(G.gases)) {
        if (I === "o2" || I === "n2") continue;
        G.gases[I] = 0;
      }
      G.garbageCollect();
      airUpdateTurf(O);
    }
    for (const U of O.contents) {
      if (!U.isType("/obj/machinery/atmospherics/components/unary")) continue;
      const V = U as unknown as { welded: boolean };
      if (V.welded) continue;
      V.welded = true;
      U.updateIcon();
      U.visibleMessage(`<span class='danger'>The ${escapeHtml(U.name)} sealed shut!</span>`);
    }
    for (const L of O.contents) if (L instanceof Living) L.extinguish();
    for (const I of O.contents) if (I instanceof Item) (I as Item & { extinguish?(): void }).extinguish?.();
  }
  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (mover.passFlags & PASSGLASS) return true;
    return super.canPass(mover, target, from);
  }
}

registerType("/obj/effect/particle_effect/foam", Foam);
registerType("/obj/effect/particle_effect/foam/firefighting", FirefightingFoam);
registerType("/obj/effect/particle_effect/foam/metal", MetalFoam);
registerType("/obj/effect/particle_effect/foam/metal/iron", IronFoam);
registerType("/obj/effect/particle_effect/foam/metal/resin", ResinFoam);
registerType("/obj/effect/particle_effect/foam/metal/smart", MetalSmartFoam);
registerType("/obj/effect/particle_effect/foam/smart", SmartFoam);
registerType("/obj/effect/particle_effect/foam/long_life", LongLifeFoam);
registerType("/obj/structure/foamedmetal", FoamedMetal);
registerType("/obj/structure/foamedmetal/iron", IronFoamedMetal);
registerType("/obj/structure/foamedmetal/resin", FoamedResin);
