// Smoke (game/objects/effects/effect_system/effects_smoke.dm). A smoke spread puts a puff on its tile that spreads to
// the air-connected tiles around it, a step every decisecond, until its amount runs out; each puff lasts a few
// processing ticks and then fades. Plain smoke only blocks sight; bad smoke makes people cough, drop what they hold and
// choke, and halves the laser beams passing through; sleeping smoke puts them to sleep; chemical smoke carries
// reagents, touching everything it covers and being breathed in. Internals, a gas mask or no need to breathe protect.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { distance } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { Obj } from "../../engine/obj";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { log, LogCategory } from "../../log";
import { messageAdmins } from "../announce";
import { pick } from "../util";
import { airOf, airUpdateTurf, Hotspot } from "../atmos/air";
import { Scrubber, VentPump } from "../atmos/unary_devices";

const CARDINALS = [1, 2, 4, 8];
/** BLOCK_GAS_SMOKE_EFFECT: masks, glasses and helmets that keep smoke out */
export const BLOCK_GAS_SMOKE_EFFECT = 1 << 2;

/** has_smoke_protection(): no need to breathe, or a sealed mask, glasses or helmet */
export function hasSmokeProtection(C: Carbon): boolean {
  if (C instanceof Human) {
    for (const I of [C.slots.wear_mask, C.slots.glasses]) if (I && (I as Item & { clothingFlags?: number }).clothingFlags! & BLOCK_GAS_SMOKE_EFFECT) return true;
    const head = C.slots.head as (Item & { clothingFlags?: number }) | null;
    if (head?.isType("/obj/item/clothing") && (head.clothingFlags ?? 0) & BLOCK_GAS_SMOKE_EFFECT) return true;
  }
  return C.hasTrait(Trait.NoBreath);
}

/** smoke_delay: a mob is smoked at most once a second */
const smokeDelay = new WeakSet<Carbon>();

export class Smoke extends Obj {
  override type = "/obj/effect/particle_effect/smoke";
  override anchored = true;
  amount = 4;
  lifetime = 5;
  /** Blocks sight when there's enough of it */
  opaque = true;
  reagents = new Reagents(500, this);
  private processing = false;

  override initialize() {
    super.initialize();
    this.pixelX = -32;
    this.pixelY = -32;
    SSobj.processing.add(this);
    this.processing = true;
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  /** fade_out(): sixteen frames of fading, no longer opaque below 160 alpha */
  fadeOut(frames = 16) {
    if (this.alpha === 0) return;
    if (frames === 0) frames = 1;
    const step = this.alpha / frames;
    let i = 0;
    const tick = () => {
      if (this.destroyed || i++ >= frames) return;
      this.alpha = Math.max(0, this.alpha - step);
      if (this.alpha < 160) this.opacity = false;
      this.addTimer(tick, 0.5);
    };
    tick();
  }
  /** kill_smoke() */
  killSmoke() {
    SSobj.processing.delete(this);
    this.processing = false;
    this.fadeOut();
    this.addTimer(() => this.qdel(), 10);
  }
  process(): number | string | void {
    this.lifetime--;
    if (this.lifetime < 1) {
      this.killSmoke();
      return PROCESS_KILL;
    }
    const T = this.getTurf();
    for (const L of [...(T?.contents ?? [])]) if (L instanceof Living) this.smokeMob(L);
    return 1;
  }
  /** smoke_mob(): true if they breathed it in */
  smokeMob(C: Living): boolean {
    if (!(C instanceof Carbon)) return false;
    if (this.lifetime < 1) return false;
    if ((C as Carbon & { internal?: Item | null }).internal || hasSmokeProtection(C)) return false;
    if (smokeDelay.has(C)) return false;
    smokeDelay.add(C);
    this.addTimer(() => smokeDelay.delete(C), 10);
    return true;
  }
  /** spread_smoke(): to every air-connected neighbour without smoke, then on from there a decisecond later */
  spreadSmoke() {
    const tLoc = this.getTurf();
    if (!tLoc) return;
    const newsmokes: Smoke[] = [];
    for (const T of tLoc.atmosAdjacentTurfs ?? []) {
      // No spreading where there's already smoke
      if (T.contents.some((c) => c instanceof Smoke && !c.destroyed)) continue;
      for (const L of [...T.contents]) if (L instanceof Living) this.smokeMob(L);
      const S = world.spawn<Smoke>(this.type, T);
      this.reagents.copyTo(S.reagents, this.reagents.total);
      S.dir = pick(CARDINALS);
      S.amount = this.amount - 1;
      if (this.color) S.color = this.color;
      S.lifetime = this.lifetime;
      if (S.amount > 0) {
        if (S.opaque) S.opacity = true;
        newsmokes.push(S);
      }
    }
    // The smoke spreads rapidly, but not instantly
    if (newsmokes.length) this.addTimer(() => {
      for (const SM of newsmokes) if (!SM.destroyed) SM.spreadSmoke();
    }, 1);
  }
}

/** Bad smoke: coughing, dropping what you hold, and choking */
export class BadSmoke extends Smoke {
  override type = "/obj/effect/particle_effect/smoke/bad";
  override lifetime = 8;
  override smokeMob(M: Living): boolean {
    if (!super.smokeMob(M)) return false;
    M.dropAllHeld();
    M.adjustOxyLoss(1);
    M.emote("cough");
    return true;
  }
  /** CanPass(): a laser beam passing through loses half its damage */
  override canPass(mover: Movable) {
    if (mover.isType("/obj/item/projectile/beam")) {
      const B = mover as Movable & { damage: number };
      B.damage = B.damage / 2;
    }
    return true;
  }
}
/** Nanofrost smoke */
export class FreezingSmoke extends Smoke {
  override type = "/obj/effect/particle_effect/smoke/freezing";
  override opaque = false;
  override initialize() {
    super.initialize();
    this.color = "#B2FFFF";
  }
}
/** Sleeping smoke */
export class SleepingSmoke extends Smoke {
  override type = "/obj/effect/particle_effect/smoke/sleeping";
  override lifetime = 10;
  override initialize() {
    super.initialize();
    this.color = "#9C3636";
  }
  override smokeMob(M: Living): boolean {
    if (!super.smokeMob(M)) return false;
    M.sleeping(200);
    M.emote("cough");
    return true;
  }
}
/** Chemical smoke: its reagents touch everything it covers, and are breathed in */
export class ChemSmoke extends Smoke {
  override type = "/obj/effect/particle_effect/smoke/chem";
  override lifetime = 10;
  override process(): number | string | void {
    const r = super.process();
    if (r !== 1) return r;
    const T = this.getTurf();
    if (!T) return r;
    const fraction = 1 / (initial<number>(this.type, "lifetime") ?? 10);
    for (const AM of [...T.contents]) {
      if (AM.type === this.type) continue;
      // Hidden under the floor
      if ((T as Turf & { intact?: boolean }).intact && (AM as Atom & { level?: number }).level === 1) continue;
      this.reagents.reaction(AM, ReagentMethod.Touch, fraction);
    }
    this.reagents.reaction(T, ReagentMethod.Touch, fraction);
    return 1;
  }
  override smokeMob(M: Living): boolean {
    if (this.lifetime < 1) return false;
    if (!(M instanceof Carbon)) return false;
    if ((M as Carbon & { internal?: Item | null }).internal || hasSmokeProtection(M)) return false;
    const fraction = 1 / (initial<number>(this.type, "lifetime") ?? 10);
    this.reagents.copyTo(M.reagents, fraction * this.reagents.total);
    this.reagents.reaction(M, ReagentMethod.Ingest, fraction);
    return true;
  }
}
/** Transparent smoke: the base type, never opaque */
export class TransparentSmoke extends Smoke {
  override type = "/obj/effect/particle_effect/smoke/transparent";
  override opaque = false;
}

/** /datum/effect_system/smoke_spread and its subtypes */
export class SmokeSpread {
  amount = 10;
  location: Turf | null = null;
  holder: Atom | null = null;
  constructor(public effectType = "/obj/effect/particle_effect/smoke") {}
  /** set_up(radius, loca) */
  setUp(radius = 5, loca: Atom | null) {
    this.location = loca?.isTurf() ? (loca as Turf) : loca?.getTurf() ?? null;
    this.amount = radius;
    return this;
  }
  attach(atom: Atom) {
    this.holder = atom;
  }
  start() {
    if (this.holder) this.location = this.holder.getTurf();
    if (!this.location) return;
    const S = world.spawn<Smoke>(this.effectType, this.location);
    S.amount = this.amount;
    if (S.amount) S.spreadSmoke();
  }
}

/** /datum/effect_system/smoke_spread/freezing: nanofrost. Chills the air around it, turns plasma into nitrogen, puts out fires and freezes vents shut */
export class FreezingSmokeSpread extends SmokeSpread {
  blast = 0;
  temperature = 2;
  weldvents = true;
  distcheck = true;
  constructor() {
    super("/obj/effect/particle_effect/smoke/freezing");
  }
  /** set_up(radius, loca, blast_radius) */
  override setUp(radius = 5, loca: Atom | null, blastRadius = 0) {
    super.setUp(radius, loca);
    this.blast = blastRadius;
    return this;
  }
  /** Chilled() */
  private chilled(T: Turf) {
    if (!T.isType("/turf/open")) return;
    const G = airOf(T);
    if (G) {
      // Otherwise we'd get silliness like people using Nanofrost to kill people through walls with cold air
      if (!this.distcheck || (this.location && distance(T, this.location) < this.blast)) G.temperature = this.temperature;
      airUpdateTurf(T);
      for (const H of [...T.contents]) if (H instanceof Hotspot) H.qdel();
      if (G.gases.plasma) {
        G.gases.nitrogen = (G.gases.nitrogen ?? 0) + G.gases.plasma;
        G.gases.plasma = 0;
        G.garbageCollect();
      }
    }
    if (this.weldvents) {
      for (const U of T.contents) {
        // Must be an unwelded vent pump or vent scrubber
        if (!(U instanceof VentPump || U instanceof Scrubber) || U.welded) continue;
        U.welded = true;
        U.updateIcon();
        U.visibleMessage(`<span class='danger'>${escapeHtml(U.name)} was frozen shut!</span>`);
      }
    }
    for (const L of T.contents) if (L instanceof Living) L.extinguish();
    for (const I of T.contents) if (I instanceof Item) (I as Item & { extinguish?(): void }).extinguish?.();
  }
  override start() {
    if (this.blast && this.location) for (const T of world.turfsInRange(this.location, this.blast)) this.chilled(T);
    super.start();
  }
}

/** /datum/effect_system/smoke_spread/freezing/decon: room temperature, and leaves the vents alone */
export class DeconSmokeSpread extends FreezingSmokeSpread {
  override temperature = 293.15;
  override distcheck = false;
  override weldvents = false;
}

/** /datum/effect_system/smoke_spread/chem: carries a copy of the reagents, coloured by them, and tells the admins */
export class ChemSmokeSpread extends SmokeSpread {
  chemholder = new Reagents(500, null);
  constructor() {
    super("/obj/effect/particle_effect/smoke/chem");
  }
  setUpChem(carry: Reagents, radius = 1, loca: Atom | null, silent = false) {
    this.location = loca?.isTurf() ? (loca as Turf) : loca?.getTurf() ?? null;
    this.amount = radius;
    carry.copyTo(this.chemholder, carry.total);
    if (!silent) {
      const contained = carry.list.map((R) => ` ${R.type.split("/").pop()} `).join("");
      const where = this.location ? `${this.location.area.name} (${this.location.x}, ${this.location.y}, ${this.location.z})` : "nowhere";
      const key = (carry.owner as (Atom & { fingerprintslast?: string | null }) | null)?.fingerprintslast ?? null;
      messageAdmins(`Smoke: (${where})${contained ? `[${contained}]` : ""}. ${key ? `Key: ${key}` : "No associated key"}.`);
      log(LogCategory.Game, `A chemical smoke reaction has taken place in (${where})${contained ? `[${contained}]` : ""}. ${key ? `Last touched by ${key}` : "No associated key"}.`);
    }
    return this;
  }
  /** Where the first puff appears: its location */
  protected startLocation(): Atom | null {
    return this.location;
  }
  override start() {
    const mixcolor = this.chemholder.mixColor();
    if (this.holder) this.location = this.holder.getTurf();
    const where = this.startLocation();
    if (!where) return;
    const S = world.spawn<ChemSmoke>(this.effectType, where);
    // One unit can't be split
    if (this.chemholder.total > 1) this.chemholder.copyTo(S.reagents, this.chemholder.total);
    if (mixcolor) S.color = mixcolor;
    S.amount = this.amount;
    // Spread straight away, so the smoke attacks mobs at once
    if (S.amount) S.spreadSmoke();
  }
}

/**
 * /datum/effect_system/smoke_spread/chem/smoke_machine: faint smoke carrying up to twenty units of a copy, which uses
 * up a little more of the source the less efficient its maker is. It starts wherever it's told, even inside a mob (the
 * vape's), and spreads from that turf
 */
export class SmokeMachineSpread extends ChemSmokeSpread {
  private loc: Atom | null = null;
  constructor() {
    super();
    this.effectType = "/obj/effect/particle_effect/smoke/chem/smoke_machine";
  }
  setUpMachine(carry: Reagents, setting = 1, efficiency = 10, loc: Atom | null = null) {
    this.amount = setting;
    carry.copyTo(this.chemholder, 20);
    carry.removeAny((this.amount * 16) / efficiency);
    this.loc = loc;
    return this;
  }
  protected override startLocation(): Atom | null {
    return this.holder ? this.location : this.loc;
  }
}

/** do_smoke() */
export function doSmoke(range = 0, location: Atom | null = null, smokeType = "/obj/effect/particle_effect/smoke") {
  new SmokeSpread(smokeType).setUp(range, location).start();
}

registerType("/obj/effect/particle_effect/smoke", Smoke);
registerType("/obj/effect/particle_effect/smoke/bad", BadSmoke);
registerType("/obj/effect/particle_effect/smoke/freezing", FreezingSmoke);
registerType("/obj/effect/particle_effect/smoke/sleeping", SleepingSmoke);
registerType("/obj/effect/particle_effect/smoke/chem", ChemSmoke);
registerType("/obj/effect/particle_effect/smoke/transparent", TransparentSmoke);

void Item;
