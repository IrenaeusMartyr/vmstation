// Anomalies (game/objects/effects/anomalies.dm) and their cores (assembly/signaler.dm's /signaler/anomaly).
// They wander, do their thing every second, and go off when their time runs out. Signal the core's frequency and
// code at them to neutralize one (the core drops for research). The supermatter makes flux, grav and pyro ones;
// the anomaly events make all of them.
import { teleportBeacons } from "../items/beacon";
import type { Signal } from "../radio_frequency";
import { dirTo } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { Item } from "../../engine/item";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Effect, doSparks } from "./effects";
import { globalProc } from "../../engine/datum";
import { Fullscreen } from "../../engine/fullscreen";
import type { Countdown } from "./countdown";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Living } from "../mobs/living";
import { setSuicide, suicideLog } from "../mobs/suicide";
import { Carbon, Human } from "../mobs/human";
import { Signaler } from "../items/assembly";
import { explosion } from "../explosion";
import { priorityAnnounce } from "../announce";
import { airOf, airUpdate } from "../atmos/air";
import { GasMixture } from "../atmos/gas";
import { pollGhosts, pollGhostCandidates } from "../ghost_poll";
import { log, LogCategory } from "../../log";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "./teleport";
import { pick, prob, rand, pTheir } from "../util";
import { GravityField, makeField } from "../fields";

const e = escapeHtml;
const ALLDIRS = [1, 2, 4, 8, 5, 6, 9, 10];
/** MIN_FREE_FREQ / MAX_FREE_FREQ */
const MIN_FREE_FREQ = 1201, MAX_FREE_FREQ = 1599;

/** step_towards() */
export function stepTowards(m: Movable, target: Atom, ignoreAnchored = false) {
  const a = m.getTurf(), b = target.getTurf();
  if (!a || !b || a === b) return false;
  return m.step(dirTo(a.x, a.y, b.x, b.y), ignoreAnchored);
}
const dist = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
/** orange(r): everything in range but the center */
function orange(center: Atom, r: number): Atom[] {
  const c = center.getTurf();
  return [...world.inRange(center, r)].filter((a) => a !== center && a !== c && !(a.isTurf() && a === c));
}
function rangeOf(center: Atom, r: number): Atom[] {
  return [...world.inRange(center, r)];
}
/** get_edge_target_turf(): the map edge in that direction */
function edgeTarget(from: Atom, dir: number): Turf | null {
  const t = from.getTurf();
  if (!t) return null;
  const lvl = world.level(t.z);
  if (!lvl) return null;
  let x = t.x, y = t.y;
  if (dir & 1) y = lvl.height;
  if (dir & 2) y = 1;
  if (dir & 4) x = lvl.width;
  if (dir & 8) x = 1;
  return world.turfAt(x, y, t.z);
}

export class Anomaly extends Effect {
  override type = "/obj/effect/anomaly";
  movechance = 70;
  aSignal: AnomalyCore | null = null;
  impactArea: Atom | null = null;
  lifespan = 990;
  deathTime = 0;
  countdownColour: string | null = null;
  countdown: Countdown | null = null;

  override initialize() {
    super.initialize();
    this.density = false;
    this.lightRange = 3;
    SSobj.processing.add(this);
    this.impactArea = this.getTurf()?.area ?? null;
    this.aSignal = world.spawn<AnomalyCore>("/obj/item/assembly/signaler/anomaly", null);
    this.aSignal.forceMove(this);
    this.aSignal.name = `${this.name} core`;
    this.aSignal.code = rand(1, 100);
    this.aSignal.anomalyType = this.type;
    let f = rand(MIN_FREE_FREQ, MAX_FREE_FREQ);
    if (f % 2 === 0) f++; // signaler frequencies are always uneven
    this.aSignal.setFrequency(f);
    this.deathTime = world.time + this.lifespan;
    this.addTimer(() => {
      // Initialize(mapload, new_lifespan): whoever made us may have set a lifespan right after
      this.deathTime = world.time + this.lifespan;
      const countdown = world.spawn<Countdown>("/obj/effect/countdown/anomaly", this);
      if (this.countdownColour) countdown.textColor = this.countdownColour;
      countdown.start();
      this.countdown = countdown;
    }, 0);
  }
  /** new /obj/effect/anomaly/x(loc, lifespan) */
  setLifespan(ds: number) {
    this.lifespan = ds;
    this.deathTime = world.time + ds;
  }
  process() {
    this.anomalyEffect();
    if (this.deathTime < world.time) {
      if (this.loc) this.detonate();
      this.qdel();
      return PROCESS_KILL;
    }
    return undefined;
  }
  override qdel() {
    SSobj.processing.delete(this);
    this.countdown?.qdel();
    super.qdel();
  }
  anomalyEffect() {
    if (prob(this.movechance)) this.step(pick(ALLDIRS));
  }
  detonate() {}
  override exAct(severity: number) {
    if (severity === 1) this.qdel();
  }
  /** The core's signal reached us: fizzle out and drop the core */
  anomalyNeutralize() {
    const t = this.getTurf();
    if (t) world.spawn("/obj/effect/particle_effect/smoke/bad", t);
    for (const o of [...this.contents]) if (t) o.forceMove(t);
    this.qdel();
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("analyzer") && this.aSignal) {
      user.toChat(`<span class='notice'>Analyzing... ${e(this.name)}'s unstable field is fluctuating along frequency ${(this.aSignal.frequency / 10).toFixed(1)}, code ${this.aSignal.code}.</span>`);
      return true;
    }
    return false;
  }
}

/** The gravitational anomaly: drags things in, throws loose things at people, knocks over whoever touches it */
export class GravAnomaly extends Anomaly {
  override type = "/obj/effect/anomaly/grav";
  boing = false;
  override anomalyEffect() {
    super.anomalyEffect();
    this.boing = true;
    for (const o of orange(this, 4)) if (o instanceof Obj && !o.anchored) stepTowards(o, this);
    for (const m of rangeOf(this, 0)) if (m instanceof Living) this.gravShock(m);
    for (const m of orange(this, 4)) if (m instanceof Living && !(m as Living & { negatesGravity?(): boolean }).negatesGravity?.()) stepTowards(m, this);
    for (const o of rangeOf(this, 0)) {
      if (!(o instanceof Obj) || o.anchored || o === this) continue;
      const target = world.mobsInView(this, 4).find((m) => m instanceof Living && !m.stat);
      if (target) o.throwAt(target.getTurf()!, 5, 10, null);
    }
  }
  override crossed(thing: Movable) {
    this.gravShock(thing);
  }
  override bumpedBy(thing: Movable) {
    this.gravShock(thing);
  }
  gravShock(a: Atom) {
    if (!this.boing || !(a instanceof Living) || a.stat) return;
    a.paralyze(40);
    const here = this.getTurf(), there = a.getTurf();
    if (here && there) {
      const target = edgeTarget(a, dirTo(here.x, here.y, there.x, there.y) || pick([1, 2, 4, 8]));
      if (target) a.throwAt(target, 5, 1, null);
    }
    this.boing = false;
  }
}

/** The high gravity anomaly: a gravity field of its own about it */
export class HighGravAnomaly extends GravAnomaly {
  override type = "/obj/effect/anomaly/grav/high";
  gravField: GravityField | null = null;
  override initialize() {
    super.initialize();
    this.setupGravField();
  }
  private setupGravField() {
    this.gravField = makeField(() => new GravityField(), { currentRange: 7, host: this, gravityValue: rand(0, 3) });
  }
  override destroy() {
    this.gravField?.qdel();
    this.gravField = null;
    super.destroy();
  }
}

/** The flux wave anomaly: shocks whatever touches it, explodes at the end (unless the supermatter made it) */
export class FluxAnomaly extends Anomaly {
  override type = "/obj/effect/anomaly/flux";
  canshock = false;
  shockdamage = 20;
  explosive = true;
  override initialize() {
    super.initialize();
    this.density = true;
  }
  override anomalyEffect() {
    super.anomalyEffect();
    this.canshock = true;
    for (const m of rangeOf(this, 0)) if (m instanceof Living) this.mobShock(m);
  }
  override crossed(thing: Movable) {
    this.mobShock(thing);
  }
  override bumpedBy(thing: Movable) {
    this.mobShock(thing);
  }
  override bump(thing: Atom) {
    this.mobShock(thing);
    return super.bump(thing);
  }
  mobShock(m: Atom) {
    if (!this.canshock || !(m instanceof Living)) return;
    this.canshock = false; // so you don't instakill yourself slamming into it five times in a second
    if (m instanceof Carbon) {
      m.electrocuteAct(this.shockdamage, this.name, 1, m instanceof Human);
      return;
    }
    m.adjustFireLoss(this.shockdamage);
    m.visibleMessage(`<span class='danger'>${e(m.name)} was shocked by the ${e(this.name)}!</span>`, "<span class='userdanger'>You feel a powerful shock coursing through your body!</span>", "<span class='italics'>You hear a heavy electrical crack.</span>");
  }
  override detonate() {
    const t = this.getTurf();
    if (this.explosive) explosion(this, 1, 4, 16, 18); // low devastation, but hits a lot of stuff
    else if (t) doSparks(1, true, t);
  }
}

/** The bluespace anomaly: blinks people around it, and at the end moves a whole chunk of the station to a beacon */
export class BluespaceAnomaly extends Anomaly {
  override type = "/obj/effect/anomaly/bluespace";
  override initialize() {
    super.initialize();
    this.density = true;
  }
  override anomalyEffect() {
    super.anomalyEffect();
    for (const m of rangeOf(this, 1)) if (m instanceof Living) blink(m, 4);
  }
  override bumpedBy(thing: Movable) {
    if (thing instanceof Living) blink(thing, 8);
  }
  override detonate() {
    const area = this.impactArea as (Atom & { turfs: Turf[] }) | null;
    const from = area?.turfs.length ? pick(area.turfs) : null;
    if (!from) return;
    const beacons = [...teleportBeacons];
    if (!beacons.length) return;
    const to = pick(beacons).getTurf()!;
    to.playSound("sound/effects/phasein.ogg", 100, true);
    priorityAnnounce("Massive bluespace translocation detected.", "Anomaly Alert");
    const flashed = new Set<Mob>();
    for (const m of world.mobsInView(to, 7)) if (m instanceof Carbon && m.flashAct()) flashed.add(m);
    const dx = to.x - from.x, dy = to.y - from.y;
    const movers: Movable[] = [];
    for (let x = from.x - 12; x <= from.x + 12; x++) for (let y = from.y - 12; y <= from.y + 12; y++) {
      const t = world.turfAt(x, y, from.z);
      if (t) for (const a of t.contents) if (!a.anchored && !a.isType("/obj/item/beacon")) movers.push(a);
    }
    for (const a of movers) {
      // Move() first for its checks, and forced there if it can't
      const dest = world.turfAt(a.x + dx, a.y + dy, to.z);
      if (dest) a.forceMove(dest);
      // Don't flash if we're already doing an effect
      if (a instanceof Mob && !flashed.has(a) && a.client) this.blueEffect(a);
    }
  }
  /** blue_effect(): two seconds of sparkles over their view */
  blueEffect(M: Mob) {
    M.overlayFullscreen(BLUE_EFFECT_CATEGORY, Fullscreen.BlueSparkles);
    globalProc.addTimer(() => M.clearFullscreen(BLUE_EFFECT_CATEGORY, 0), 20);
  }
}
const BLUE_EFFECT_CATEGORY = "bluespace_anomaly";
/** do_teleport(M, M's turf, radius) */
/** do_teleport(M, locate(M.x, M.y, M.z), radius) on the bluespace channel */
function blink(m: Movable, radius: number) {
  const here = m.getTurf();
  if (here) doTeleport(m, here, { precision: radius, channel: TELEPORT_CHANNEL_BLUESPACE });
}

/** The pyroclastic anomaly: puffs out burning plasma, and becomes a fire slime at the end */
export class PyroAnomaly extends Anomaly {
  override type = "/obj/effect/anomaly/pyro";
  ticks = 0;
  override anomalyEffect() {
    super.anomalyEffect();
    if (++this.ticks < 5) return;
    this.ticks = 0;
    spawnGas(this.getTurf(), "o2=5;plasma=5;TEMP=1000");
  }
  override detonate() {
    void this.makepyroslime();
  }
  /** makepyroslime() */
  async makepyroslime() {
    const T = this.getTurf();
    // Make it hot and burny for the new slime
    if (T && !T.density) spawnGas(T, "o2=500;plasma=500;TEMP=1000");
    const S = world.spawn<Living & { setColour(c: string): void; rabid: boolean; amountGrown: number; evolve(): void }>("/mob/living/simple_animal/slime", T);
    S.setColour(pick(["red", "orange"]));
    S.rabid = true;
    S.amountGrown = 10; // SLIME_EVOLUTION_THRESHOLD
    S.evolve();
    // pollCandidatesForMob(): nobody if the slime is gone by the end
    const candidates = await pollGhostCandidates("Do you want to play as a pyroclastic anomaly slime?", "pAI", null, 10, "slime");
    if (S.destroyed || !S.loc || !candidates.length) return;
    const chosen = pick(candidates);
    chosen.setMob(S);
    log(LogCategory.Game, `${chosen.userkey} was made into a slime by pyroclastic anomaly at ${T ? `${T.area.name} (${T.x},${T.y},${T.z})` : "nullspace"}.`);
  }
}
/** atmos_spawn_air() */
function spawnGas(t: Turf | null, mix: string) {
  const air = airOf(t);
  if (!t || !air) return;
  air.merge(GasMixture.parse(mix));
  airUpdate(t);
}

/** The vortex anomaly: tears up the floor around it and throws everything at people */
export class VortexAnomaly extends Anomaly {
  override type = "/obj/effect/anomaly/bhole";
  override anomalyEffect() {
    super.anomalyEffect();
    if (!this.loc?.isTurf()) return void this.qdel(); // a black hole can't be contained in anything
    this.grav(rand(0, 3), rand(2, 3), 50, 25);
    for (const o of rangeOf(this, 2)) {
      if (o === this) return; // the original stops here, so only things listed before us get thrown
      if (!(o instanceof Obj)) continue;
      if (!o.anchored) {
        const target = world.mobsInView(this, 4).find((m) => m instanceof Living && !m.stat);
        if (target) o.throwAt(target.getTurf()!, 7, 5, null);
      } else o.exAct(2);
    }
  }
  grav(r: number, exForce: number, pullChance: number, turfRemovalChance: number) {
    for (let t = -r; t < r; t++) {
      this.affectCoord(this.x + t, this.y - r, exForce, pullChance, turfRemovalChance);
      this.affectCoord(this.x - t, this.y + r, exForce, pullChance, turfRemovalChance);
      this.affectCoord(this.x + r, this.y + t, exForce, pullChance, turfRemovalChance);
      this.affectCoord(this.x - r, this.y - t, exForce, pullChance, turfRemovalChance);
    }
  }
  affectCoord(x: number, y: number, exForce: number, pullChance: number, turfRemovalChance: number) {
    const t = world.turfAt(x, y, this.z);
    if (!t) return;
    if (prob(pullChance)) {
      for (const o of [...t.contents]) {
        if (o instanceof Obj) {
          if (o.anchored) o.exAct(exForce);
          else stepTowards(o, this);
        }
      }
      for (const m of [...t.contents]) if (m instanceof Living) stepTowards(m, this);
    }
    if (prob(turfRemovalChance)) t.exAct(exForce);
  }
}

/** The neutralized core of an anomaly; while the anomaly lives, its core's signal shuts it down */
export class AnomalyCore extends Signaler {
  override type = "/obj/item/assembly/signaler/anomaly";
  anomalyType = "/obj/effect/anomaly";
  /** receive_signal(): the right code neutralises the anomalies on its tile */
  override receiveSignal(signal: Signal) {
    if (!signal || signal.data.code !== this.code) return false;
    if (this.suicider) this.manualSuicide(this.suicider);
    for (const a of [...(this.getTurf()?.contents ?? [])]) if (a instanceof Anomaly && !a.destroyed) a.anomalyNeutralize();
    return true;
  }
  /** manual_suicide(): the signal warps the body apart */
  override manualSuicide(user: Living) {
    user.visibleMessage(`<span class='suicide'>${e(user.name)}'s ${e(this.name)} is reacting to the radio signal, warping ${pTheir(user)} body!</span>`);
    setSuicide(user, true);
    suicideLog(user);
    user.gib();
  }
  override attackSelf() {
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("analyzer")) user.toChat(`<span class='notice'>Analyzing... ${e(this.name)}'s stabilized field is fluctuating along frequency ${(this.frequency / 10).toFixed(1)}, code ${this.code}.</span>`);
    return super.attackBy(item, user);
  }
}

/** new /obj/effect/anomaly/<kind>(turf, lifespan) */
export function spawnAnomaly<T extends Anomaly = Anomaly>(path: string, t: Turf, lifespan?: number): T {
  const a = world.spawn<T>(path, t);
  if (lifespan) a.setLifespan(lifespan);
  return a;
}

registerType("/obj/effect/anomaly", Anomaly);
registerType("/obj/effect/anomaly/grav", GravAnomaly);
registerType("/obj/effect/anomaly/grav/high", HighGravAnomaly);
registerType("/obj/effect/anomaly/flux", FluxAnomaly);
registerType("/obj/effect/anomaly/bluespace", BluespaceAnomaly);
registerType("/obj/effect/anomaly/pyro", PyroAnomaly);
registerType("/obj/effect/anomaly/bhole", VortexAnomaly);
registerType("/obj/item/assembly/signaler/anomaly", AnomalyCore);
