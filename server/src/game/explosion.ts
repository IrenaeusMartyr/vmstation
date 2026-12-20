// Explosions, ported from datums/explosion.dm and effect_system/effects_explosion.dm. An explosion waits a tick (so
// whatever set it off can delete itself first), then sounds and shakes for everyone on the z-level, flashes those who
// can see it, and works outward from the epicentre. Each tile's distance grows with the explosion block of every tile
// between it and the epicentre (walls, closed doors, reinforced windows), which decides whether it is devastated,
// heavily or lightly hit; tiles within the flame range may catch fire, and loose items are thrown outward.
// The bomb cap lives in the settings (VMSTATION_BOMB_CAP_*): vm/station raised it so a maximum-size bomb takes out a
// real chunk of the station.
import { playSoundLocal, randomFrequency } from "../engine/sound";
import { globalProc, TICK_LAG } from "../engine/datum";
import { world } from "../engine/world";
import type { Turf } from "../engine/turf";
import type { Atom } from "../engine/atom";
import { Obj } from "../engine/obj";
import { Item } from "../engine/item";
import { settings } from "../config";
import { log, LogCategory } from "../log";
import { Living } from "./mobs/living";
import { escapeHtml } from "../engine/atom";
import { dirTo } from "@vmstation/shared";
import { messageAdminsHtml } from "./announce";
import { rangedTarget } from "./effects/edge";
import { SmokeSpread } from "./effects/smoke";
import { pick, pickWeight, rand } from "./util";
import { SSblackbox, FeedbackType } from "./blackbox";

const EXPLOSION_THROW_SPEED = 4;
/** EXPLODE_DEVASTATE, EXPLODE_HEAVY, EXPLODE_LIGHT */
export const EXPLODE_NONE = 0;
export const EXPLODE_DEVASTATE = 1;
export const EXPLODE_HEAVY = 2;
export const EXPLODE_LIGHT = 3;
/** EXPLOSION_BLOCK_PROC: the object works its block out itself (doors and windows only block while closed) */
export const EXPLOSION_BLOCK_PROC = -1;
/** world.view */
const WORLD_VIEW = 7;

let idCounter = 0;

/** ZTRAIT_BOMBCAP_MULTIPLIER: lavaland takes bigger bombs, Reebe smaller */
const BOMBCAP_MULTIPLIERS: Record<string, number> = { mining: 2, reebe: 0.5 };

/** /datum/effect_system/explosion: the fireball, a spray of burning particles, and maybe smoke */
function explosionEffect(location: Turf, smoke: boolean) {
  const E = world.spawn("/obj/effect/explosion", location);
  E.addTimer(() => E.qdel(), 1000);
  for (let i = 1; i <= 10; i++) {
    const P = world.spawn("/obj/effect/particle_effect/expl_particles", location) as Atom & { step?(d: number): boolean };
    const direct = pick([1, 2, 4, 8, 5, 6, 9, 10]);
    const stepsAmt = Number(pickWeight({ 1: 25, 2: 50, 3: 100, 4: 200 } as Record<string, number>));
    let j = 0;
    const tick = () => {
      if (P.destroyed) return;
      if (j++ >= stepsAmt) return P.qdel();
      P.step?.(direct);
      P.addTimer(tick, 100);
    };
    tick();
  }
  if (smoke) globalProc.addTimer(() => new SmokeSpread().setUp(2, location).start(), 500);
}

/** spiral_range_turfs(): every turf within a square range, nearest rings first */
export function spiralRangeTurfs(range: number, center: Turf): Turf[] {
  const out: Turf[] = [center];
  for (let r = 1; r <= range; r++) {
    for (let x = center.x - r; x <= center.x + r; x++) {
      for (let y = center.y - r; y <= center.y + r; y++) {
        if (Math.max(Math.abs(x - center.x), Math.abs(y - center.y)) !== r) continue;
        const t = world.turfAt(x, y, center.z);
        if (t) out.push(t);
      }
    }
  }
  return out;
}

/** CaculateExplosionBlock(): each turf's block, from itself (while dense) and everything on it */
function explosionBlockOf(T: Turf): number {
  let block = T.density ? T.explosionBlock : 0;
  for (const O of T.contents) {
    if (!(O instanceof Obj)) continue;
    block += O.getExplosionBlock();
  }
  return block;
}


/**
 * explosion(): devastation, heavy and light impact ranges, with the flash range (which defaults to the devastation
 * range) and flame range (which defaults to the light range). Capped by the bomb cap unless told otherwise.
 */
export function explosion(epicenterAtom: Atom | null, devastationRange: number, heavyImpactRange: number, lightImpactRange: number, flashRange: number | null = null, adminlog = true, ignorecap = false, flameRange: number | null = null, silent = false, smoke = false) {
  const id = ++idCounter;
  const epicenter = epicenterAtom?.getTurf();
  if (!epicenter) return;
  if (flameRange === null) flameRange = lightImpactRange;
  if (flashRange === null) flashRange = devastationRange;
  // The uncapped explosion, for the doppler arrays
  const origDev = devastationRange;
  const origHeavy = heavyImpactRange;
  const origLight = lightImpactRange;
  const origMaxDistance = Math.max(devastationRange, heavyImpactRange, lightImpactRange, flashRange, flameRange);
  // The level's bomb cap multiplier (ZTRAIT_BOMBCAP_MULTIPLIER)
  const capMultiplier = BOMBCAP_MULTIPLIERS[world.level(epicenter.z)?.trait ?? ""] ?? 1;
  if (!ignorecap) {
    const cap = settings.game.bombCap;
    devastationRange = Math.min(cap.devastation * capMultiplier, devastationRange);
    heavyImpactRange = Math.min(cap.heavy * capMultiplier, heavyImpactRange);
    lightImpactRange = Math.min(cap.light * capMultiplier, lightImpactRange);
    flashRange = Math.min(cap.flash * capMultiplier, flashRange);
    flameRange = Math.min(cap.light * capMultiplier, flameRange);
  }
  const [dev, heavy, light, flash, flame] = [devastationRange, heavyImpactRange, lightImpactRange, flashRange, flameRange];
  explosionSources.set(id, epicenterAtom);
  // stoplag(): a tick so the thing that set it off can delete itself first, rather than being caught in its own explosion
  globalProc.addTimer(() => {
    try {
      runExplosion(id, epicenter, dev, heavy, light, flash, flame, adminlog, silent, smoke, origDev, origHeavy, origLight, origMaxDistance);
    } finally {
      explosionSources.delete(id);
    }
  }, TICK_LAG);
}
/** explosion_source: what set off each explosion under way (GLOB.explosions), by its id */
const explosionSources = new Map<number, Atom | null>();
export const explosionSourceOf = (id: number) => explosionSources.get(id) ?? null;

function runExplosion(id: number, epicenter: Turf, devastationRange: number, heavyImpactRange: number, lightImpactRange: number, flashRange: number, flameRange: number, adminlog: boolean, silent: boolean, smoke: boolean, origDev: number, origHeavy: number, origLight: number, origMaxDistance: number) {
  if (epicenter.destroyed) {
    const now = world.turfAt(epicenter.x, epicenter.y, epicenter.z);
    if (!now) return;
    epicenter = now;
  }
  const startedAt = performance.now();
  const maxRange = Math.max(devastationRange, heavyImpactRange, lightImpactRange, flameRange);
  const where = `${epicenter.area?.name ?? "nowhere"} (${epicenter.x}, ${epicenter.y}, ${epicenter.z})`;
  if (adminlog) {
    messageAdminsHtml(`Explosion with size (${devastationRange}, ${heavyImpactRange}, ${lightImpactRange}, ${flameRange}) in ${escapeHtml(where)}`);
    log(LogCategory.Game, `Explosion with size (${devastationRange}, ${heavyImpactRange}, ${lightImpactRange}, ${flameRange}) in ${where}`);
  }
  const x0 = epicenter.x;
  const y0 = epicenter.y;
  const z0 = epicenter.z;
  SSblackbox.recordFeedback(FeedbackType.Associative, "explosion", 1, {
    dev: devastationRange, heavy: heavyImpactRange, light: lightImpactRange, flash: flashRange, flame: flameRange, orig_dev: origDev, orig_heavy: origHeavy, orig_light: origLight,
    x: x0, y: y0, z: z0, area: epicenter.area?.type, time: new Date().toISOString().slice(0, 19).replace("T", " "),
  });

  // Sounds: the closer you are the louder, a distant rumble for the big ones, and the camera shakes
  // 3/7/14 works out to 80 + 35
  const farDist = heavyImpactRange * 5 + devastationRange * 20;
  if (!silent) {
    const sound = pick(["sound/effects/explosion1", "sound/effects/explosion2"]);
    const heard = { frequency: randomFrequency(), falloff: 5 };
    for (const p of world.players) {
      const MT = p.mob?.getTurf();
      if (!MT || MT.z !== z0) continue;
      const dist = Math.max(Math.abs(MT.x - x0), Math.abs(MT.y - y0));
      const baseshake = origMaxDistance - dist > 0 ? Math.sqrt((origMaxDistance - dist) * 0.1) : 0;
      // Inside the blast radius plus most of a screen
      if (dist <= Math.round(maxRange + WORLD_VIEW - 2)) {
        playSoundLocal(p.mob!, epicenter, sound, 100, true, heard);
        if (baseshake > 0) p.sendFx({ kind: "shake", duration: 2500, strength: Math.max(0, Math.min(10, baseshake)) });
      } else if (dist <= farDist) {
        // A far explosion outside the blast radius; small bombs aren't heard all over the station
        let farVolume = Math.max(30, Math.min(50, farDist));
        if (dist <= farDist * 0.5) farVolume += 50;
        playSoundLocal(p.mob!, epicenter, "sound/effects/explosionfar.ogg", farVolume, true, heard);
        if (baseshake > 0) p.sendFx({ kind: "shake", duration: 1000, strength: Math.max(0, Math.min(2.5, baseshake * 0.25)) });
      }
    }
  }

  if (heavyImpactRange > 1) explosionEffect(epicenter, smoke);

  // Flash those who can see it
  if (flashRange) for (const L of world.mobsInView(epicenter, flashRange)) if (L instanceof Living) L.flashAct();

  const affectedTurfs = spiralRangeTurfs(maxRange, epicenter);
  // Reactionary explosions: walls, closed doors and reinforced windows soak up the blast
  const blockAt = new Map<string, number>();
  for (const T of affectedTurfs) blockAt.set(`${T.x},${T.y}`, explosionBlockOf(T));
  const explodedThisTick: Turf[] = [];

  for (const T of affectedTurfs) {
    const initDist = Math.hypot(T.x - x0, T.y - y0);
    let dist = initDist;
    // Walk back to the epicentre adding up the blocks on the way (by position: a tile may have been replaced since)
    let tx = T.x;
    let ty = T.y;
    while (tx !== x0 || ty !== y0) {
      tx += Math.sign(x0 - tx);
      ty += Math.sign(y0 - ty);
      const step = world.turfAt(tx, ty, z0);
      if (step) dist += blockAt.get(`${tx},${ty}`) ?? 0;
    }
    const flameDist = dist < flameRange;
    const throwDist = dist;
    let severity: number;
    if (dist < devastationRange) severity = EXPLODE_DEVASTATE;
    else if (dist < heavyImpactRange) severity = EXPLODE_HEAVY;
    else if (dist < lightImpactRange) severity = EXPLODE_LIGHT;
    else severity = EXPLODE_NONE;

    // Explosives going off in a bag set off the other explosives in it
    if (T === epicenter && severity) {
      const items: Atom[] = [];
      for (const A of T.contents) if (!A.preventContentExplosion()) items.push(...A.getAllContents());
      for (const A of items) if (!A.destroyed) A.exAct(severity);
    }

    // Mostly for ambience
    let here: Turf = T.destroyed ? (world.turfAt(T.x, T.y, T.z) ?? T) : T;
    if (flameDist && Math.random() < 0.4 && !here.isType("/turf/open/space") && !here.density) world.spawn("/obj/effect/hotspot", here);

    if (severity > EXPLODE_NONE) {
      here.explosionLevel = Math.max(here.explosionLevel, severity);
      here.explosionId = id;
      here.exAct(severity);
      here = world.turfAt(T.x, T.y, T.z) ?? here;
      explodedThisTick.push(here);
    }

    // Throw things around
    const throwDir = dirTo(x0, y0, T.x, T.y);
    for (const I of [...here.contents]) {
      if (!(I instanceof Item) || I.anchored || I.destroyed) continue;
      const lo = Math.round(throwDist);
      const throwRange = lo <= maxRange ? rand(lo, maxRange) : rand(maxRange, lo);
      const throwAt = rangedTarget(I, throwDir, throwRange);
      if (throwAt) I.throwAt(throwAt, throwRange, EXPLOSION_THROW_SPEED, null);
    }
  }
  for (const T of explodedThisTick) T.explosionLevel = 0;

  const took = (performance.now() - startedAt) / 1000;
  // Machines that report explosions (the doppler arrays)
  world.events.emit("explosionSensed", epicenter, devastationRange, heavyImpactRange, lightImpactRange, took, origDev, origHeavy, origLight);
}

(world as unknown as { explosion: typeof explosion }).explosion = explosion;


/**
 * empulse(): everything (tiles and their contents) closer than heavyRange takes a heavy pulse, at exactly heavyRange
 * an even chance of heavy or light, and out to lightRange a light one.
 */
export function empulse(epicenter: Atom | null, heavyRange: number, lightRange: number, logIt = false) {
  if (!epicenter) return;
  const t = epicenter.isTurf() ? (epicenter as Turf) : epicenter.loc?.getTurf();
  if (!t) return;
  if (logIt) {
    messageAdminsHtml(`EMP with size (${heavyRange}, ${lightRange}) in area ${escapeHtml(t.area?.name ?? "")} `);
    log(LogCategory.Game, `EMP with size (${heavyRange}, ${lightRange}) in area ${t.area?.name ?? ""} `);
  }
  if (heavyRange > 1) world.spawn("/obj/effect/temp_visual/emp/pulse", t);
  if (heavyRange > lightRange) lightRange = heavyRange;
  for (const n of world.turfsInRange(t, lightRange)) {
    const distance = Math.max(0, Math.max(Math.abs(n.x - t.x), Math.abs(n.y - t.y)));
    for (const T of [n, ...n.contents]) {
      if (T.destroyed) continue;
      if (distance < heavyRange) T.empAct(1);
      else if (distance === heavyRange) T.empAct(Math.random() < 0.5 ? 1 : 2);
      else if (distance <= lightRange) T.empAct(2);
    }
  }
  return true;
}

/** GLOB.DYN_EX_SCALE */
export let DYN_EX_SCALE = 0.5;
export function setDynExScale(scale: number) {
  DYN_EX_SCALE = scale;
}
/** dyn_explosion(): an explosion sized from a single power value (100 power is a 5/10/20 explosion) */
export function dynExplosion(epicenter: Atom | null, power: number, flashRange: number, adminlog = true, ignorecap = true, flameRange = 0, silent = false, smoke = true) {
  if (!power) return;
  // round() with one argument rounds down
  const range = Math.floor((2 * power) ** DYN_EX_SCALE);
  explosion(epicenter, Math.floor(range * 0.25), Math.floor(range * 0.5), Math.floor(range), flashRange * range, adminlog, ignorecap, flameRange * range, silent, smoke);
}

Obj.explosion = explosion;
