// Radiation. Ported from datums/radiation_wave.dm, __HELPERS/radiation.dm, datums/components/radioactive.dm,
// controllers/subsystem/radiation.dm and the rad_act()s (mob/living, turf/open, the hardsuit helmets).
// A pulse sends a wave out in each cardinal direction; each wave widens by a tile per step, hits everything in
// its row (and what they carry, unless it's shielded), loses strength to walls and the like, and dies once it
// falls under background level. Strong waves can leave things contaminated, and contaminated things pulse too.
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import type { Turf } from "../engine/turf";
import { Master, ProcessingSubsystem, PROCESS_KILL } from "../controllers/master";
import { log, LogCategory } from "../log";
import { prob } from "./util";
import { investigateLog, InvestigateSubject } from "./investigate";
import { SSblackbox, FeedbackType } from "./blackbox";
import { gasHooks } from "./atmos/gas";

export const RAD_BACKGROUND_RADIATION = 9;
export const RAD_MOB_COEFFICIENT = 0.2;
export const RAD_MOB_SKIN_PROTECTION = 1 / RAD_MOB_COEFFICIENT + RAD_BACKGROUND_RADIATION;
export const RAD_OVERDOSE_REDUCTION = 0.000001;
export const RAD_BURN_THRESHOLD = 1000;
export const RAD_NO_INSULATION = 1;
export const RAD_VERY_LIGHT_INSULATION = 0.9;
export const RAD_LIGHT_INSULATION = 0.8;
export const RAD_MEDIUM_INSULATION = 0.7;
export const RAD_HEAVY_INSULATION = 0.6;
export const RAD_EXTREME_INSULATION = 0.5;
export const RAD_MINIMUM_CONTAMINATION = 350;
export const RAD_CONTAMINATION_CHANCE_COEFFICIENT = 0.01;
export const RAD_CONTAMINATION_STR_COEFFICIENT = 0.25;
export const RAD_DISTANCE_COEFFICIENT = 1;
export const RAD_HALF_LIFE = 90;
export const RAD_PROTECT_CONTENTS = 1;
export const RAD_NO_CONTAMINATE = 2;

/** SSradiation: waves and contaminated things, once a second */
export const SSradiation = Master.add(new ProcessingSubsystem("radiation", 1000, 45));

/** Things a wave never touches */
const IGNORED = ["/mob/dead", "/mob/camera", "/obj/effect", "/obj/docking_port", "/obj/item/projectile"];
/** Things a wave touches but never contaminates */
const NO_CONTAMINATE = ["/turf", "/mob", "/obj/structure/cable", "/obj/machinery/atmospherics", "/obj/item/ammo_casing", "/obj/item/implant", "/obj/singularity"];
const ignored = (a: Atom) => IGNORED.some((p) => a.isType(p));

/** get_rad_contents(): the thing and everything inside it, not looking past anything that shields its contents */
export function getRadContents(location: Atom): Atom[] {
  const out: Atom[] = [];
  const queue: Atom[] = [location];
  while (queue.length) {
    const thing = queue.shift()!;
    if (ignored(thing)) continue;
    out.push(thing);
    if (thing.radFlags & RAD_PROTECT_CONTENTS) continue;
    queue.push(...thing.contents);
  }
  return out;
}

const turn = (dir: number, angle: number) => {
  const order = [1, 5, 4, 6, 2, 10, 8, 9];
  const i = order.indexOf(dir);
  return order[(i + Math.round(angle / 45) + 8 * 4) % 8];
};

/** /datum/radiation_wave */
export class RadiationWave {
  destroyed = false;
  source: string;
  masterTurf: Turf | null;
  steps = 0;
  sideDirs: number[];
  constructor(src: Atom, public moveDir: number, public intensity = 0, public rangeModifier = RAD_DISTANCE_COEFFICIENT, public canContaminate = true) {
    this.source = `${src.name} [${src.id}]`;
    this.masterTurf = src.getTurf();
    this.sideDirs = [turn(moveDir, 90), turn(moveDir, -90)];
    SSradiation.processing.add(this);
  }
  qdel() {
    this.destroyed = true;
    SSradiation.processing.delete(this);
  }
  process() {
    this.masterTurf = this.masterTurf?.getStep(this.moveDir) ?? null;
    if (!this.masterTurf) return void this.qdel();
    this.steps++;
    const atoms = this.getRadAtoms();
    // INVERSE_SQUARE(intensity, max(range_modifier*steps, 1), 1)
    const strength = this.steps > 1 ? this.intensity / Math.max(this.rangeModifier * this.steps, 1) ** 2 : this.intensity;
    if (strength < RAD_BACKGROUND_RADIATION) return void this.qdel();
    this.radiate(atoms, Math.floor(strength));
    this.checkObstructions(atoms);
  }
  /** The row of tiles the wave front covers this step */
  getRadAtoms(): Atom[] {
    const atoms: Atom[] = [];
    let distance = this.steps;
    if (this.moveDir === 1 || this.moveDir === 2) distance--; // otherwise corners overlap
    atoms.push(...getRadContents(this.masterTurf!));
    for (const d of this.sideDirs) {
      let place: Turf | null = this.masterTurf;
      for (let i = 1; i <= distance; i++) {
        place = place?.getStep(d) ?? null;
        if (!place) break;
        atoms.push(...getRadContents(place));
      }
    }
    return atoms;
  }
  /** Insulators in the front weaken the whole wave, shared out over its width */
  checkObstructions(atoms: Atom[]) {
    let width = this.steps;
    if (this.moveDir === 1 || this.moveDir === 2) width--;
    width = 1 + 2 * width;
    for (const thing of atoms) {
      if (thing.destroyed) continue;
      if (thing.radInsulation !== RAD_NO_INSULATION) this.intensity *= 1 - (1 - thing.radInsulation) / width;
    }
  }
  radiate(atoms: Atom[], strength: number) {
    const contaminationChance = (strength - RAD_MINIMUM_CONTAMINATION) * RAD_CONTAMINATION_CHANCE_COEFFICIENT * Math.min(1, 1 / (this.steps * this.rangeModifier));
    for (const thing of atoms) {
      if (thing.destroyed) continue;
      thing.radAct(strength);
      if (!this.canContaminate || NO_CONTAMINATE.some((p) => thing.isType(p))) continue;
      if (prob(contaminationChance)) {
        if (thing.radFlags & RAD_NO_CONTAMINATE) continue;
        contaminate(thing, (strength - RAD_MINIMUM_CONTAMINATION) * RAD_CONTAMINATION_STR_COEFFICIENT, this.source);
      }
    }
  }
}

let lastHugePulse = -Infinity;
/** radiation_pulse() */
export function radiationPulse(source: Atom, intensity: number, rangeModifier = RAD_DISTANCE_COEFFICIENT, logIt = false, canContaminate = true) {
  if (!source.getTurf()) return false;
  for (const dir of [1, 2, 4, 8]) new RadiationWave(source, dir, intensity, rangeModifier, canContaminate);
  for (const thing of getRadContents(source)) if (!thing.destroyed) thing.radAct(intensity);
  if (intensity > 3000 && world.time > lastHugePulse + 20000) {
    lastHugePulse = world.time;
    logIt = true;
  }
  if (logIt) {
    const t = source.getTurf();
    log(LogCategory.Game, `Radiation pulse with intensity: ${intensity} and range modifier: ${rangeModifier} in ${t?.area?.name ?? "?"} (${t?.x},${t?.y},${t?.z})`);
  }
  return true;
}

type Contaminated = Atom & { radioactive?: Radioactive | null; radioactiveStrength?: number };

/** /datum/component/radioactive: a contaminated thing, pulsing as it decays */
export class Radioactive {
  destroyed = false;
  constructor(public parent: Contaminated, public strength: number, public source: string, public halfLife = RAD_HALF_LIFE, public canContaminate = true) {
    if (strength > RAD_MINIMUM_CONTAMINATION) warnContamination(this);
    SSradiation.processing.add(this);
    parent.radioactiveStrength = strength;
  }
  process() {
    if (this.parent.destroyed) return this.remove(), PROCESS_KILL;
    if (!prob(50)) return undefined;
    radiationPulse(this.parent, this.strength, RAD_DISTANCE_COEFFICIENT * 2, false, this.canContaminate);
    if (!this.halfLife) return undefined;
    this.strength -= this.strength / this.halfLife;
    this.parent.radioactiveStrength = Math.round(this.strength);
    if (this.strength <= RAD_BACKGROUND_RADIATION) return this.remove(), PROCESS_KILL;
    return undefined;
  }
  /** rad_attack: hitting something with it */
  radAttack(target: Atom) {
    radiationPulse(this.parent, this.strength / 20);
    target.radAct(this.strength / 2);
    if (this.halfLife) this.strength -= this.strength / this.halfLife;
  }
  examine(user: Atom): string {
    const master = this.parent;
    let out = "";
    const near = Math.max(Math.abs(master.x - user.x), Math.abs(master.y - user.y)) <= 1 && master.z === user.z;
    if (near) out += `The air around ${master.name} feels warm`;
    const s = this.strength;
    const lead = out ? " and it " : `${master.name} `;
    if (s >= 50 && s < 200) out += `${lead}feels weird to look at.`;
    else if (s >= 200 && s < 500) out += `${lead}seems to be glowing a bit.`;
    else if (s >= 500) out += `${lead}hurts to look at.`;
    else out += ".";
    return out;
  }
  remove() {
    this.destroyed = true;
    SSradiation.processing.delete(this);
    if (this.parent.radioactive === this) {
      this.parent.radioactive = null;
      this.parent.radioactiveStrength = 0;
    }
  }
}

/** AddComponent(/datum/component/radioactive, ...): COMPONENT_DUPE_UNIQUE_PASSARGS, the stronger one wins */
export function contaminate(thing: Atom, strength: number, source: string, halfLife = RAD_HALF_LIFE, canContaminate = true) {
  const t = thing as Contaminated;
  if (t.radioactive && !t.radioactive.destroyed) {
    if (t.radioactive.halfLife) t.radioactive.strength = Math.max(t.radioactive.strength, strength);
    t.radioactiveStrength = Math.round(t.radioactive.strength);
    return t.radioactive;
  }
  t.radioactive = new Radioactive(t, strength, source, halfLife, canContaminate);
  return t.radioactive;
}

/** Washing it off (showers, the decontamination stuff) */
export function cleanseContamination(thing: Atom) {
  (thing as Contaminated).radioactive?.remove();
}

/** SSradiation.warn(): strong contamination goes in the radiation investigate log, once per thing */
const warned = new WeakSet<Atom>();
function warnContamination(c: Radioactive) {
  const master = c.parent;
  if (warned.has(master)) return;
  warned.add(master);
  SSblackbox.recordFeedback(FeedbackType.Tally, "contaminated", 1, master.type);
  investigateLog(master, `has become contaminated with enough radiation to contaminate other objects. || Source: ${c.source} || Strength: ${c.strength}`, InvestigateSubject.Radiation);
}

// Examining something contaminated tells you; hitting things with it irradiates them
world.events.on("examineExtra", (thing: Contaminated, user: Atom, lines: string[]) => {
  if (thing.radioactive && !thing.radioactive.destroyed) lines.push(thing.radioactive.examine(user));
});
world.events.on("touched", (target: Atom, _user: Atom, item: Contaminated | null) => {
  if (item?.radioactive && !item.radioactive.destroyed) item.radioactive.radAttack(target);
});

// Fusion and burning tritium
gasHooks.radiationPulse = (location, intensity) => void radiationPulse(location as Turf, intensity);
