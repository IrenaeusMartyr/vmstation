// do_teleport() and its helpers (datums/helper_datums/teleport.dm). Teleporting most effects just deletes them.
// Bluespace teleports are thrown off by bags of holding and spark at both ends; quantum ones spark in rainbow colours.
// A no-teleport area or trait stops it, and the destination may intercept a channel (holy water blessings block cult
// teleports). find_safe_turf() picks a random breathable, comfortable floor on the station.
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { Living } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { doSparks } from "./effects";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { pick, rand } from "../util";

export const TELEPORT_CHANNEL_BLUESPACE = "bluespace";
export const TELEPORT_CHANNEL_QUANTUM = "quantum";
export const TELEPORT_CHANNEL_WORMHOLE = "wormhole";
export const TELEPORT_CHANNEL_MAGIC = "magic";
export const TELEPORT_CHANNEL_CULT = "cult";
export const TELEPORT_CHANNEL_FREE = "free";

/** An effect played at the departure or arrival point (an effect system's attach() and start()) */
export type TeleportEffect = (location: Atom) => void;

/** is_transition_turf(): a space tile at the map edge that leads to another z-level */
export function isTransitionTurf(T: Turf): boolean {
  if (!T.isType("/turf/open/space")) return false;
  const L = world.level(T.z);
  if (!L) return false;
  const EDGE = 7;
  return T.x <= EDGE || T.y <= EDGE || T.x > L.width - EDGE || T.y > L.height - EDGE;
}

/** Everything inside an atom, at any depth (GetAllContents() without the atom itself) */
function allContents(A: Atom): Atom[] {
  const out: Atom[] = [];
  const walk = (a: Atom) => {
    for (const c of a.contents) {
      out.push(c);
      walk(c);
    }
  };
  walk(A);
  return out;
}

export interface TeleportOptions {
  /** 0 is exact; null gets the bag of holding penalty only */
  precision?: number | null;
  /** false uses Move(), which dense things can block */
  forceMove?: boolean;
  effectin?: TeleportEffect | null;
  effectout?: TeleportEffect | null;
  asoundin?: string | null;
  asoundout?: string | null;
  noEffects?: boolean;
  channel?: string;
  /** Ignores no-teleport areas and traits */
  forced?: boolean;
}

/** do_teleport() */
export function doTeleport(teleatom: Movable, destination: Atom, opts: TeleportOptions = {}): boolean {
  let precision = opts.precision ?? 0;
  const forceMove = opts.forceMove ?? true;
  const channel = opts.channel ?? TELEPORT_CHANNEL_BLUESPACE;
  let effectin = opts.effectin ?? null;
  let effectout = opts.effectout ?? null;
  // Teleporting most effects just deletes them
  if (teleatom.isType("/obj/effect") && !teleatom.isType("/obj/effect/dummy/chameleon") && !teleatom.isType("/obj/effect/wisp") && !teleatom.isType("/obj/effect/mob_spawn")) {
    teleatom.qdel();
    return false;
  }
  if (channel === TELEPORT_CHANNEL_BLUESPACE) {
    if (teleatom.isType("/obj/item/storage/backpack/holding")) precision = rand(1, 100);
    const bagholding = allContents(teleatom).filter((a) => a.isType("/obj/item/storage/backpack/holding"));
    if (bagholding.length) {
      precision = Math.max(rand(1, 100) * bagholding.length, 100);
      if (teleatom instanceof Living) teleatom.toChat("<span class='warning'>The bluespace interface on your bag of holding interferes with the teleport!</span>");
    }
    // Sparks at both ends, unless told otherwise
    if ((!effectin || !effectout) && !opts.noEffects) {
      const sparks: TeleportEffect = (loc) => doSparks(5, loc);
      effectin ??= sparks;
      effectout ??= sparks;
    }
  } else if (channel === TELEPORT_CHANNEL_QUANTUM) {
    // Rainbow sparks
    if ((!effectin || !effectout) && !opts.noEffects) {
      const sparks: TeleportEffect = (loc) => {
        const T = loc.getTurf();
        if (!T) return;
        for (let i = 0; i < Math.min(5, 3); i++) {
          const s = world.spawn("/obj/effect/particle_effect/sparks/quantum", T);
          s.pixelX = rand(-8, 8);
          s.pixelY = rand(-8, 8);
        }
      };
      effectin ??= sparks;
      effectout ??= sparks;
    }
  }
  const curturf = teleatom.getTurf();
  const destturf = getTeleportTurf(destination.getTurf(), precision);
  if (!destturf || !curturf || isTransitionTurf(destturf)) return false;
  const A = curturf.area;
  const B = destturf.area;
  if (!opts.forced && ((teleatom as Movable & { hasTrait?(t: Trait): boolean }).hasTrait?.(Trait.NoTeleport) || A?.noteleport || B?.noteleport)) return false;
  // COMSIG_ATOM_INTERCEPT_TELEPORT
  const intercept = { blocked: false };
  world.events.emit("interceptTeleport", destturf, channel, curturf, intercept);
  if (intercept.blocked) return false;
  telePlaySpecials(teleatom, curturf, effectin, opts.asoundin ?? null);
  let success: boolean;
  if (forceMove) {
    teleatom.forceMove(destturf);
    success = teleatom.loc === destturf;
  } else {
    // Move() onto a distant turf: anything dense there stops it
    success = !destturf.isBlocked(teleatom);
    if (success) teleatom.forceMove(destturf);
  }
  if (success) {
    log(LogCategory.Game, `${(teleatom as Movable & { ckey?: string | null }).ckey ?? teleatom.name} has teleported from ${curturf.area.name} (${curturf.x}, ${curturf.y}, ${curturf.z}) to ${destturf.area.name} (${destturf.x}, ${destturf.y}, ${destturf.z})`);
    telePlaySpecials(teleatom, destturf, effectout, opts.asoundout ?? null);
    if (teleatom.isType("/mob/living/simple_animal/hostile/megafauna")) messageAdmins(`${teleatom.name} has teleported from ${curturf.x}, ${curturf.y}, ${curturf.z} to ${destturf.x}, ${destturf.y}, ${destturf.z}.`);
  }
  if (teleatom instanceof Mob) (teleatom as Mob & { cancelCamera?(): void }).cancelCamera?.();
  return true;
}

/** tele_play_specials() */
function telePlaySpecials(teleatom: Movable, location: Atom | null, effect: TeleportEffect | null, sound: string | null) {
  if (!location || teleatom instanceof Observer) return;
  if (sound) world.playSound(location, sound, 60, true);
  effect?.(location);
}

/** find_safe_turf(): a random floor with air most things can breathe, at a comfortable temperature and pressure */
export function findSafeTurf(zlevel: number | null = null, zlevels: number[] | null = null, extendedSafetyChecks = false): Turf | null {
  if (!zlevels) zlevels = zlevel ? [zlevel] : world.levelsWithTrait("station").map((l) => l.z);
  if (!zlevels.length) return null;
  const HARDCODED = new Set(["o2", "n2", "co2", "plasma"]);
  for (let cycle = 0; cycle < 1000; cycle++) {
    const z = pick(zlevels);
    const L = world.level(z);
    if (!L) continue;
    const F = world.turfAt(rand(1, L.width), rand(1, L.height), z);
    if (!F || !F.isType("/turf/open/floor")) continue;
    const air = (F as Turf & { air?: { gases: Record<string, number>; get(id: string): number; temperature: number; pressure(): number } | null }).air;
    if (!air) continue;
    // Can most things breathe?
    if (Object.keys(air.gases).some((id) => !HARDCODED.has(id) && air.get(id) > 0)) continue;
    if (!(air.get("o2") >= 16)) continue;
    if (air.get("plasma")) continue;
    if (air.get("co2") >= 10) continue;
    // Goldilocks temperatures and pressures
    if (air.temperature <= 270 || air.temperature >= 360) continue;
    const pressure = air.pressure();
    if (pressure <= 20 || pressure >= 550) continue;
    if (extendedSafetyChecks && F.isType("/turf/open/lava")) {
      const safe = F.contents.some((c) => c.isType("/obj/structure/lattice/catwalk") || (c.isType("/obj/structure/stone_tile") && !(c as Atom & { fallen?: boolean }).fallen));
      if (!safe) continue;
    }
    // Probably safe
    return F;
  }
  return null;
}

/** get_teleport_turfs() */
export function getTeleportTurfs(center: Turf | null, precision = 0): Turf[] {
  if (!center) return [];
  if (!precision) return [center];
  const out: Turf[] = [];
  for (const T of world.turfsInRange(center, precision)) {
    // Avoid these
    if (isTransitionTurf(T)) continue;
    if (!T.area?.noteleport) out.push(T);
  }
  return out;
}
/** get_teleport_turf() */
export function getTeleportTurf(center: Turf | null, precision = 0): Turf | null {
  const L = getTeleportTurfs(center, precision);
  return L.length ? pick(L) : null;
}

// blessing.dm: holy water blessings block cult teleports into the tile
world.events.on("interceptTeleport", (dest: Turf, channel: string, _origin: Turf, out: { blocked: boolean }) => {
  if (channel === TELEPORT_CHANNEL_CULT && dest.contents.some((c) => c.isType("/obj/effect/blessing"))) out.blocked = true;
});
