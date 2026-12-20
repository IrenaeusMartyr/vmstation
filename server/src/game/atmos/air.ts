// SSair and turf atmospherics, ported from controllers/subsystem/air.dm and modules/atmospherics/environmental
// (LINDA_system.dm, LINDA_turf_tile.dm and LINDA_fire.dm).
//
// Every open turf holds a gas mixture (space holds an immutable vacuum). Turfs whose air differs from a neighbour's
// are active: each air tick they archive, share with their atmos-adjacent neighbours, react, and update their gas
// overlays. Turfs that exchange air are joined into excited groups; a group that stays busy for a few cycles is
// averaged out in one step (self_breakdown), and one that goes quiet is dismantled and its turfs put to sleep.
// Air moving between tiles builds up pressure differences that push loose objects around (spacewind). Hot tiles
// conduct heat through walls and windows (superconductivity), and hotspots are the fires that burn on tiles with
// plasma or tritium and oxygen.
import { TurfWet } from "../turfs/wet_floor";
import { dirTo, dirOffset, turnAround, CARDINALS, NORTH, SOUTH, EAST, WEST, NORTHEAST, NORTHWEST, SOUTHEAST, SOUTHWEST, UP, DOWN } from "@vmstation/shared";
import { Subsystem, Master } from "../../controllers/master";
import { world } from "../../engine/world";
import { initial, resolvedVars } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { Turf, ChangeTurfFlag, getStepMultiz, getDirMultiz, dirInverseMultiz } from "../../engine/turf";
import type { Atom } from "../../engine/atom";
import { Movable, MOVE_FORCE_DEFAULT, MOVE_FORCE_PUSH_RATIO, MOVE_FORCE_FORCEPUSH_RATIO } from "../../engine/movable";
import { OpenTurf, Space } from "../turfs/turfs";
import { Effect } from "../effects/effects";
import { Living } from "../mobs/living";
import {
  GasMixture,
  TurfGasMixture,
  SpaceGasMixture,
  ImmutableGasMixture,
  gasHooks,
  T0C,
  T20C,
  TCMB,
  CELL_VOLUME,
  HEAT_CAPACITY_VACUUM,
  M_CELL_WITH_RATIO,
  MINIMUM_AIR_TO_SUSPEND,
  MINIMUM_MOLES_DELTA_TO_MOVE,
  MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER,
  MINIMUM_TEMPERATURE_FOR_SUPERCONDUCTION,
  MINIMUM_TEMPERATURE_START_SUPERCONDUCTION,
  WINDOW_HEAT_TRANSFER_COEFFICIENT,
  EXCITED_GROUP_BREAKDOWN_CYCLES,
  EXCITED_GROUP_DISMANTLE_CYCLES,
  FIRE_MINIMUM_TEMPERATURE_TO_EXIST,
  FIRE_MINIMUM_TEMPERATURE_TO_SPREAD,
  FIRE_SPREAD_RADIOSITY_SCALE,
  FIRE_GROWTH_RATE,
  PLASMA_MINIMUM_BURN_TEMPERATURE,
} from "./gas";
import { pick, prob } from "../util";
import { warn } from "../../log";

export const ATMOS_PASS_YES = 1;
export const ATMOS_PASS_NO = 0;
/** Ask the atom's canAtmosPass()/atmosBlocks() */
export const ATMOS_PASS_PROC = -1;
/** Blocks air while dense */
export const ATMOS_PASS_DENSITY = -2;
const OPENTURF_DEFAULT_ATMOS = "o2=22;n2=82;TEMP=293.15";
const GASFIRE_LAYER = 5.05;
const LIGHT_RANGE_FIRE = 3;
const LIGHT_COLOR_FIRE = "#FAA019";

// ---- gas mixtures on turfs ----

/** The mutable air on an open turf, or null for space and closed turfs */
export function airOf(t: Turf | null | undefined): GasMixture | null {
  if (!t || !(t instanceof OpenTurf) || t instanceof Space) return null;
  return t.air ?? null;
}

/** /datum/gas_mixture/copy_from_turf(): the turf's initial_gas_mix, at the turf's own temperature if it was mapped differently */
export function copyFromTurf(mix: GasMixture, model: Turf) {
  mix.parseGasString(String((model as Turf & { initialGasMix?: string }).initialGasMix ?? resolvedVars(model.type).initialGasMix ?? OPENTURF_DEFAULT_ATMOS));
  const parent = model.type.slice(0, model.type.lastIndexOf("/"));
  const own = Number(resolvedVars(model.type).temperature ?? T20C);
  const parents = Number((parent && resolvedVars(parent)?.temperature) ?? T20C);
  if (model.temperature !== own || model.temperature !== parents) mix.temperature = model.temperature;
  return true;
}

/** return_air(): an open turf's own air (space's immutable vacuum included); closed turfs give a fresh copy of their initial air */
export function returnAir(t: Turf): GasMixture {
  if (t instanceof OpenTurf && t.air) return t.air;
  const mix = new GasMixture();
  copyFromTurf(mix, t);
  return mix;
}

/** assume_air(): machines putting gas into a tile */
export function assumeAir(t: Turf, giver: GasMixture | null): boolean {
  if (!giver || !(t instanceof OpenTurf) || !t.air) return false;
  t.air.merge(giver);
  updateVisuals(t);
  return true;
}

/** remove_air(): machines taking gas out of a tile */
export function removeAir(t: Turf, amount: number): GasMixture {
  const removed = returnAir(t).remove(amount);
  if (t instanceof OpenTurf) updateVisuals(t);
  return removed;
}

/** atmos_spawn_air(): add a gas string to a tile ("plasma=50;TEMP=500") */
export function atmosSpawnAir(a: Atom, text: string) {
  const t = a.getTurf();
  if (!(t instanceof OpenTurf) || !text || !t.air) return;
  const G = new GasMixture();
  G.parseGasString(text);
  t.air.merge(G);
  archiveTurf(t);
  SSair.addToActive(t, false);
}

/** turf/archive() */
function archiveTurf(t: Turf) {
  if (t instanceof OpenTurf && t.air) {
    t.air.archive();
    t.archivedCycle = SSair.timesFired;
  }
  t.temperatureArchived = t.temperature;
}

/** update_visuals(): the gas overlays */
export function updateVisuals(t: OpenTurf) {
  const next = t.air ? t.air.visibleGases() : [];
  const key = (l?: { state: string; alpha: number }[]) => (l ?? []).map((g) => `${g.state}:${g.alpha}`).join(",");
  if (key(next) === key(t.gasOverlay)) return;
  t.gasOverlay = next.length ? next : undefined;
  t.updateIcon();
}

// ---- adjacency (LINDA_system.dm) ----

/** The CanAtmosPass var straight from the typetree (it keeps its capital C there), cached per type */
const atmosPassCache = new Map<string, number | undefined>();
function typeAtmosPass(type: string): number | undefined {
  if (!atmosPassCache.has(type)) {
    const v = initial(type, "CanAtmosPass");
    atmosPassCache.set(type, typeof v === "number" ? v : undefined);
  }
  return atmosPassCache.get(type);
}

type AtmosBlocker = Atom & { canAtmosPass?: number; atmosBlocks?(dir: number, other: Turf): boolean; blockSuperconductivity?(): boolean; flagsBorder?: boolean; fulltile?: boolean };

/** CANATMOSPASS(O, other) for an object: false if it stops air crossing toward `dir` */
function objCanAtmosPass(thing: AtmosBlocker, dir: number, other: Turf): boolean {
  // Directional windows and windoors are ATMOS_PASS_PROC in the original and only block the edge they sit on
  if (thing.flagsBorder && thing.density && !thing.atmosBlocks) return thing.fulltile ? false : thing.dir !== dir;
  const pass = thing.canAtmosPass ?? typeAtmosPass(thing.type) ?? ATMOS_PASS_YES;
  if (pass === ATMOS_PASS_PROC) return typeof thing.atmosBlocks === "function" ? !thing.atmosBlocks(dir, other) : true;
  if (pass === ATMOS_PASS_DENSITY) return !thing.density;
  return !!pass;
}

/** The CanAtmosPassVertical var from the typetree: open turfs work it out, open space always lets air through */
const verticalPassCache = new Map<string, number>();
function typeVerticalPass(type: string): number {
  let v = verticalPassCache.get(type);
  if (v === undefined) {
    const raw = initial(type, "CanAtmosPassVertical");
    v = typeof raw === "number" ? raw : ATMOS_PASS_YES;
    verticalPassCache.set(type, v);
  }
  return v;
}

/** CANVERTICALATMOSPASS(A, O) for a turf */
function verticalAtmosPass(A: Turf, O: Turf): boolean {
  const pass = typeVerticalPass(A.type);
  if (pass === ATMOS_PASS_PROC) return atmosCanPass(A, O, true);
  if (pass === ATMOS_PASS_DENSITY) return !A.density;
  return !!pass;
}

/** /turf/open/CanAtmosPass(T, vertical): can air flow between two turfs. Also records firelocks blocking superconduction.
 * Objects never block air going up or down (their CanAtmosPassVertical is ATMOS_PASS_YES) */
export function atmosCanPass(a: Turf, b: Turf, vertical = false): boolean {
  if (!(a instanceof OpenTurf)) return false;
  const dir = vertical ? getDirMultiz(a, b) : dirTo(a.x, a.y, b.x, b.y);
  const opp = vertical ? dirInverseMultiz(dir) : turnAround(dir);
  let R = vertical && !(a.zAirOut(dir, b) && b.zAirIn(dir, a));
  if (a.blocksAir || b.blocksAir) R = true;
  if (a === b) return !R;
  if (!vertical) {
    for (const O of [...a.contents, ...b.contents] as AtmosBlocker[]) {
      if (!O.isType("/obj")) continue;
      const onA = O.loc === a;
      if (!objCanAtmosPass(O, onA ? dir : opp, onA ? b : a)) {
        R = true;
        if (O.blockSuperconductivity?.()) {
          a.atmosSuperconductivity |= dir;
          b.atmosSuperconductivity |= opp;
          return false;
        }
      }
    }
  }
  a.atmosSuperconductivity &= ~dir;
  b.atmosSuperconductivity &= ~opp;
  return !R;
}

/** GLOB.cardinals_multiz */
const CARDINALS_MULTIZ = [...CARDINALS, UP, DOWN] as const;
/** GLOB.diagonals_multiz */
const DIAGONALS_MULTIZ = [
  NORTHEAST, NORTHWEST, SOUTHEAST, SOUTHWEST,
  UP | NORTH, UP | SOUTH, UP | EAST, UP | WEST, UP | NORTHEAST, UP | NORTHWEST, UP | SOUTHEAST, UP | SOUTHWEST,
  DOWN | NORTH, DOWN | SOUTH, DOWN | EAST, DOWN | WEST, DOWN | NORTHEAST, DOWN | NORTHWEST, DOWN | SOUTHEAST, DOWN | SOUTHWEST,
] as const;

/** BYOND's get_step(), which takes UP and DOWN to the next z-level whatever the level traits say */
function nativeStep(T: Turf, dir: number): Turf | null {
  const [dx, dy] = dirOffset(dir & ~(UP | DOWN));
  return world.turfAt(T.x + dx, T.y + dy, T.z + (dir & UP ? 1 : dir & DOWN ? -1 : 0));
}

/** ImmediateCalculateAdjacentTurfs(): up and down count, through turfs that let air pass vertically */
export function immediateCalculateAdjacentTurfs(src: Turf) {
  const canpass = atmosCanPass(src, src);
  const canvpass = verticalAtmosPass(src, src);
  for (const direction of CARDINALS_MULTIZ) {
    const T = getStepMultiz(src, direction);
    if (!(T instanceof OpenTurf)) continue;
    const vertical = !!(direction & (UP | DOWN));
    if (!(src.blocksAir || T.blocksAir) && (vertical ? canvpass && verticalAtmosPass(T, src) : canpass && atmosCanPass(T, src))) {
      (src.atmosAdjacentTurfs ??= new Set()).add(T);
      (T.atmosAdjacentTurfs ??= new Set()).add(src);
    } else {
      src.atmosAdjacentTurfs?.delete(T);
      if (T.atmosAdjacentTurfs) {
        T.atmosAdjacentTurfs.delete(src);
        if (!T.atmosAdjacentTurfs.size) T.atmosAdjacentTurfs = null;
      }
    }
  }
  if (src.atmosAdjacentTurfs && !src.atmosAdjacentTurfs.size) src.atmosAdjacentTurfs = null;
}

/** GetAtmosAdjacentTurfs(): with alldir, diagonals reachable through both of their shared cardinals count too */
export function getAtmosAdjacentTurfs(t: Turf, alldir = false): Turf[] {
  const adjacent = new Set(t.atmosAdjacentTurfs ?? []);
  if (alldir) {
    for (const direction of DIAGONALS_MULTIZ) {
      const S = getStepMultiz(t, direction);
      if (!S) continue;
      let matching = 0;
      for (const check of CARDINALS_MULTIZ) {
        const checkTurf = nativeStep(S, check);
        if (!checkTurf || !S.atmosAdjacentTurfs?.has(checkTurf)) continue;
        if (adjacent.has(checkTurf)) matching++;
        if (matching >= 2) {
          adjacent.add(S);
          break;
        }
      }
    }
  }
  return [...adjacent];
}

/** turf/air_update_turf(): recalculate adjacency now if `command`, and wake the tile */
export function airUpdateTurf(t: Turf, command = false) {
  if (command) immediateCalculateAdjacentTurfs(t);
  SSair.addToActive(t, command);
}

/** atom/air_update_turf(): something changed on this tile (a door opened, a wall went up) */
export function airUpdate(a: Atom, command = true) {
  if (!a.isTurf() && command && !(a.loc?.isTurf())) return;
  const t = a.getTurf();
  if (t) airUpdateTurf(t, command);
}

/** move_update_air(): a thing that blocks air moved off `T` */
export function moveUpdateAir(a: Atom, T: Atom | null) {
  if (T?.isTurf()) airUpdateTurf(T, true);
  airUpdate(a, true);
}

// Restore air flow if it was being blocked (ATMOS_PASS_PROC movables do this themselves)
Movable.restoreAirFlow = (M, T) => {
  const blocker = M as AtmosBlocker & Movable;
  const pass = blocker.canAtmosPass ?? typeAtmosPass(M.type);
  if (pass !== ATMOS_PASS_NO && !(pass === ATMOS_PASS_DENSITY && M.density)) return;
  blocker.canAtmosPass = ATMOS_PASS_YES;
  airUpdateTurf(T, true);
};

// ---- excited groups ----

export class ExcitedGroup {
  turfList: OpenTurf[] = [];
  breakdownCooldown = 0;
  dismantleCooldown = 0;
  constructor() {
    SSair.excitedGroups.add(this);
  }
  addTurf(T: OpenTurf) {
    this.turfList.push(T);
    T.excitedGroup = this;
    this.resetCooldowns();
  }
  mergeGroups(E: ExcitedGroup) {
    if (this.turfList.length > E.turfList.length) {
      SSair.excitedGroups.delete(E);
      for (const T of E.turfList) {
        T.excitedGroup = this;
        this.turfList.push(T);
      }
      this.resetCooldowns();
    } else {
      SSair.excitedGroups.delete(this);
      for (const T of this.turfList) {
        T.excitedGroup = E;
        E.turfList.push(T);
      }
      E.resetCooldowns();
    }
  }
  resetCooldowns() {
    this.breakdownCooldown = 0;
    this.dismantleCooldown = 0;
  }
  /** Average the whole group's air in one step. At roundstart space swallows any group it is part of */
  selfBreakdown(spaceIsAllConsuming = false) {
    let A: GasMixture = new GasMixture();
    const turflen = this.turfList.length;
    for (const T of this.turfList) {
      if (spaceIsAllConsuming && T.air instanceof SpaceGasMixture) {
        A = new SpaceGasMixture();
        break;
      }
      A.merge(T.air ?? null);
    }
    for (const id in A.gases) A.gases[id] /= turflen;
    for (const T of this.turfList) {
      T.air?.copyFrom(A);
      T.atmosCooldown = 0;
      updateVisuals(T);
    }
    this.breakdownCooldown = 0;
  }
  dismantle() {
    for (const T of this.turfList) {
      T.excited = false;
      T.excitedGroup = null;
      SSair.activeTurfs.delete(T);
    }
    this.garbageCollect();
  }
  garbageCollect() {
    for (const T of this.turfList) T.excitedGroup = null;
    this.turfList = [];
    SSair.excitedGroups.delete(this);
  }
}

// ---- process_cell ----

/** turf/open/process_cell() */
function processCell(src: Turf, fireCount: number) {
  if (!(src instanceof OpenTurf) || !src.air) {
    SSair.removeFromActive(src);
    return;
  }
  if (src.archivedCycle < fireCount) archiveTurf(src);
  src.currentCycle = fireCount;
  const adjacentTurfs = src.atmosAdjacentTurfs ? ([...src.atmosAdjacentTurfs] as OpenTurf[]) : [];
  let ourExcitedGroup = src.excitedGroup;
  let adjacentTurfsLength = adjacentTurfs.length;
  let cachedAtmosCooldown = src.atmosCooldown + 100;
  const planetAtmos = src.planetaryAtmos;
  if (planetAtmos) adjacentTurfsLength++;
  const ourAir = src.air;
  const lastShareCheck = () => {
    const lastShare = ourAir.lastShare;
    if (lastShare > MINIMUM_AIR_TO_SUSPEND) {
      ourExcitedGroup!.resetCooldowns();
      cachedAtmosCooldown = 0;
    } else if (lastShare > MINIMUM_MOLES_DELTA_TO_MOVE) {
      ourExcitedGroup!.dismantleCooldown = 0;
      cachedAtmosCooldown = 0;
    }
  };

  for (const enemyTile of adjacentTurfs) {
    if (fireCount <= enemyTile.currentCycle) continue;
    archiveTurf(enemyTile);
    let shouldShareAir = false;
    const enemyAir = enemyTile.air;
    if (!enemyAir) continue;
    const enemyExcitedGroup = enemyTile.excitedGroup;
    if (ourExcitedGroup && enemyExcitedGroup) {
      if (ourExcitedGroup !== enemyExcitedGroup) {
        ourExcitedGroup.mergeGroups(enemyExcitedGroup);
        ourExcitedGroup = src.excitedGroup;
      }
      shouldShareAir = true;
    } else if (ourAir.compare(enemyAir)) {
      if (!enemyTile.excited) SSair.addToActive(enemyTile);
      const EG = ourExcitedGroup ?? enemyExcitedGroup ?? new ExcitedGroup();
      if (!ourExcitedGroup) EG.addTurf(src);
      if (!enemyExcitedGroup) EG.addTurf(enemyTile);
      ourExcitedGroup = src.excitedGroup;
      shouldShareAir = true;
    }
    if (shouldShareAir) {
      const difference = ourAir.share(enemyAir, adjacentTurfsLength);
      if (difference) {
        if (difference > 0) considerPressureDifference(src, enemyTile, difference);
        else considerPressureDifference(enemyTile, src, -difference);
      }
      lastShareCheck();
    }
  }

  // Share with the atmosphere "above" a planetary turf
  if (planetAtmos) {
    const G = new GasMixture();
    copyFromTurf(G, src);
    G.archive();
    if (ourAir.compare(G)) {
      if (!ourExcitedGroup) {
        new ExcitedGroup().addTurf(src);
        ourExcitedGroup = src.excitedGroup;
      }
      ourAir.share(G, adjacentTurfsLength);
      lastShareCheck();
    }
  }

  ourAir.react(src);
  updateVisuals(src);

  if ((!ourExcitedGroup && !(ourAir.temperature > MINIMUM_TEMPERATURE_START_SUPERCONDUCTION && considerSuperconductivity(src, true))) || cachedAtmosCooldown > EXCITED_GROUP_DISMANTLE_CYCLES * 2) {
    SSair.removeFromActive(src);
  }
  src.atmosCooldown = cachedAtmosCooldown;
}

// ---- spacewind ----

/** consider_pressure_difference() */
export function considerPressureDifference(src: OpenTurf, T: Turf, difference: number) {
  SSair.highPressureDelta.add(src);
  if (difference > src.pressureDifference) {
    src.pressureDirection = dirTo(src.x, src.y, T.x, T.y);
    src.pressureDifference = difference;
  }
}

/** high_pressure_movements() */
function highPressureMovements(src: OpenTurf) {
  for (const M of [...src.contents]) {
    if (!(M instanceof Movable) || M.destroyed) continue;
    if (!M.anchored && !M.pulledBy && M.lastHighPressureMovementAirCycle < SSair.timesFired) M.experiencePressureDifference(src.pressureDifference, src.pressureDirection);
  }
}

/** atom/movable/experience_pressure_difference(): the shared push used by every movable that can be blown about */
export function basePressurePush(M: Movable, pressureDifference: number, direction: number, pressureResistanceProbDelta = 0) {
  const PROBABILITY_OFFSET = 25;
  const PROBABILITY_BASE_PRECENT = 75;
  const maxForce = Math.sqrt(pressureDifference) * (MOVE_FORCE_DEFAULT / 5);
  let moveProb = 100;
  if (M.pressureResistance > 0) moveProb = (pressureDifference / M.pressureResistance) * PROBABILITY_BASE_PRECENT - PROBABILITY_OFFSET;
  moveProb += pressureResistanceProbDelta;
  // The original's operator precedence: an anchored thing pushed hard enough moves whatever the roll
  if ((moveProb > PROBABILITY_OFFSET && prob(moveProb) && M.moveResist !== Infinity && !M.anchored && maxForce >= M.moveResist * MOVE_FORCE_PUSH_RATIO) || (M.anchored && maxForce >= M.moveResist * MOVE_FORCE_FORCEPUSH_RATIO)) {
    M.step(direction);
    M.lastHighPressureMovementAirCycle = SSair.timesFired;
  }
}
Movable.prototype.experiencePressureDifference = function (this: Movable, pressureDifference: number, direction: number, pressureResistanceProbDelta = 0) {
  // Camera mobs (AI eyes, blob overminds) and drones override this to do nothing
  if (this.isType("/mob/camera") || this.isType("/mob/living/simple_animal/drone")) return;
  basePressurePush(this, pressureDifference, direction, pressureResistanceProbDelta);
};

// ---- superconductivity ----

/** conductivity_directions() */
function conductivityDirections(t: Turf): number {
  if (t.blocksAir || !(t instanceof OpenTurf)) {
    if (t.archivedCycle < SSair.timesFired) archiveTurf(t);
    return 1 | 2 | 4 | 8;
  }
  let out = 0;
  for (const direction of CARDINALS) {
    const T = t.getStep(direction);
    if (!(T && t.atmosAdjacentTurfs?.has(T)) && !(t.atmosSuperconductivity & direction)) out |= direction;
  }
  return out;
}

const isOpen = (t: Turf): t is OpenTurf => t instanceof OpenTurf && !t.blocksAir && !!t.air;

/** neighbor_conduct_with_src(): `self` is the neighbour receiving heat from `other` */
function neighborConductWithSrc(self: Turf, other: Turf) {
  if (isOpen(self)) {
    if (isOpen(other)) other.air!.temperatureShare(self.air!, WINDOW_HEAT_TRANSFER_COEFFICIENT);
    else temperatureShareOpenToSolid(self, other);
    SSair.addToActive(self, false);
    return;
  }
  if (isOpen(other)) temperatureShareOpenToSolid(other, self);
  else shareTemperatureMutualSolid(other, self, self.thermalConductivity);
  self.temperatureExpose(null, self.temperature, 0);
}

/** super_conduct() */
export function superConduct(t: Turf) {
  const dirs = conductivityDirections(t);
  if (dirs) {
    for (const direction of CARDINALS) {
      if (!(dirs & direction)) continue;
      const neighbor = t.getStep(direction);
      if (!neighbor || !neighbor.thermalConductivity) continue;
      if (neighbor.archivedCycle < SSair.timesFired) archiveTurf(neighbor);
      neighborConductWithSrc(neighbor, t);
      considerSuperconductivity(neighbor);
    }
  }
  radiateToSpace(t);
  finishSuperconduction(t);
}

/** finish_superconduction(): open tiles even out with their own air; stop once cool */
function finishSuperconduction(t: Turf) {
  let temp = t.temperature;
  if (isOpen(t)) {
    t.temperature = t.air!.temperatureShare(null, t.thermalConductivity, t.temperature, t.heatCapacity);
    temp = t.air!.temperature;
  }
  if (temp < MINIMUM_TEMPERATURE_FOR_SUPERCONDUCTION) {
    SSair.activeSuperConductivity.delete(t);
    return false;
  }
  return true;
}

/** consider_superconductivity() */
export function considerSuperconductivity(t: Turf, starting = false): boolean {
  const threshold = starting ? MINIMUM_TEMPERATURE_START_SUPERCONDUCTION : MINIMUM_TEMPERATURE_FOR_SUPERCONDUCTION;
  if (t instanceof OpenTurf) {
    if (!t.air || t.air.temperature < threshold) return false;
    if (t.air.heatCapacity() < M_CELL_WITH_RATIO) return false;
  } else if (t.isType("/turf/closed")) {
    if (t.temperature < threshold) return false;
  }
  if (!t.thermalConductivity) return false;
  SSair.activeSuperConductivity.add(t);
  return true;
}

/** radiate_to_spess(): excess tile heat radiates out to space */
function radiateToSpace(t: Turf) {
  if (t.temperature <= T0C) return;
  const delta = t.temperatureArchived - TCMB;
  if (t.heatCapacity > 0 && Math.abs(delta) > MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER) {
    const heat = t.thermalConductivity * delta * ((t.heatCapacity * HEAT_CAPACITY_VACUUM) / (t.heatCapacity + HEAT_CAPACITY_VACUUM));
    t.temperature -= heat / t.heatCapacity;
  }
}

/** temperature_share_open_to_solid() */
function temperatureShareOpenToSolid(open: OpenTurf, sharer: Turf) {
  sharer.temperature = open.air!.temperatureShare(null, sharer.thermalConductivity, sharer.temperature, sharer.heatCapacity);
}

/** share_temperature_mutual_solid() */
function shareTemperatureMutualSolid(self: Turf, sharer: Turf, conductionCoefficient: number) {
  const delta = self.temperatureArchived - sharer.temperatureArchived;
  if (Math.abs(delta) > MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER && self.heatCapacity && sharer.heatCapacity) {
    const heat = conductionCoefficient * delta * ((self.heatCapacity * sharer.heatCapacity) / (self.heatCapacity + sharer.heatCapacity));
    self.temperature -= heat / self.heatCapacity;
    sharer.temperature += heat / sharer.heatCapacity;
  }
}

// ---- fire (LINDA_fire.dm) ----

/** turf/open/hotspot_expose(): heat on a tile with fuel and oxygen starts a fire, or feeds an existing one */
export function hotspotExpose(t: Turf, exposedTemperature: number, exposedVolume: number, soh = false) {
  if (!(t instanceof OpenTurf) || !t.air || t.air instanceof ImmutableGasMixture) return;
  const air = t.air;
  if (!air.gases || air.get("o2") < 0.5) return;
  const tox = air.get("plasma");
  const trit = air.get("tritium");
  if (t.hotspot && !t.hotspot.destroyed) {
    if (soh && (tox > 0.5 || trit > 0.5)) {
      if (t.hotspot.temperature < exposedTemperature) t.hotspot.temperature = exposedTemperature;
      if (t.hotspot.volume < exposedVolume) t.hotspot.volume = exposedVolume;
    }
    return;
  }
  if (exposedTemperature > PLASMA_MINIMUM_BURN_TEMPERATURE && (tox > 0.5 || trit > 0.5)) {
    const justSpawned = t.currentCycle < SSair.timesFired;
    t.hotspot = world.spawn<Hotspot>("/obj/effect/hotspot", t, { volume: exposedVolume * 25, temperature: exposedTemperature, justSpawned });
    SSair.addToActive(t, false);
  }
}

const gaussLerp = (x: number, x1: number, x2: number) => {
  const b = (x1 + x2) * 0.5;
  const c = (x2 - x1) / 6;
  return Math.E ** -((x - b) ** 2 / (2 * c) ** 2);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function heat2colourR(temp: number) {
  temp /= 100;
  return temp <= 66 ? 255 : Math.max(0, Math.min(255, 329.698727446 * (temp - 60) ** -0.1332047592));
}
export function heat2colourG(temp: number) {
  temp /= 100;
  return temp <= 66 ? Math.max(0, Math.min(255, 99.4708025861 * Math.log(temp) - 161.1195681661)) : Math.max(0, Math.min(255, 288.1221685293 * (temp - 60) ** -0.075148492));
}
export function heat2colourB(temp: number) {
  temp /= 100;
  if (temp >= 66) return 255;
  if (temp <= 16) return 0;
  return Math.max(0, Math.min(255, 138.5177312231 * Math.log(temp - 10) - 305.0447927307));
}
const hex2 = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0");

/** /obj/effect/hotspot: the fire on a tile, which grows from a small flame into a full-tile blaze */
export class Hotspot extends Effect {
  override type = "/obj/effect/hotspot";
  override anchored = true;
  volume = 125;
  temperature = FIRE_MINIMUM_TEMPERATURE_TO_EXIST;
  justSpawned = true;
  bypassing = false;
  visualUpdateTick = 0;
  private fireOverlays: import("@vmstation/shared").Overlay[] = [];

  override initialize() {
    super.initialize();
    this.icon = "icons/effects/fire";
    this.iconState = "1";
    this.layer = GASFIRE_LAYER;
    this.mouseOpacity = 0;
    this.lightRange = LIGHT_RANGE_FIRE;
    this.lightColor = LIGHT_COLOR_FIRE;
    SSair.hotspots.add(this);
    this.performExposure();
    this.dir = pick(CARDINALS);
    airUpdate(this, false);
  }

  performExposure() {
    const location = this.loc;
    if (!(location instanceof OpenTurf) || !location.air) return;
    location.hotspot = this;
    this.bypassing = !this.justSpawned && this.volume > CELL_VOLUME * 0.95;
    if (this.bypassing) {
      this.volume = (location.air.reactionResults.fire ?? 0) * FIRE_GROWTH_RATE;
      this.temperature = location.air.temperature;
    } else {
      const affected = location.air.removeRatio(this.volume / location.air.volume);
      if (affected) {
        affected.temperature = this.temperature;
        affected.react(this);
        this.temperature = affected.temperature;
        this.volume = (affected.reactionResults.fire ?? 0) * FIRE_GROWTH_RATE;
        assumeAir(location, affected);
      }
    }
    for (const AT of [...location.contents]) if (!AT.destroyed && AT !== this) AT.fireAct(this.temperature, this.volume);
  }

  /** update_color(): white-hot, then purple, with sparkles, lightning and a fusion haze at the extremes */
  updateColor() {
    this.fireOverlays = [];
    const temperature = this.temperature;
    let heatR = heat2colourR(temperature);
    let heatG = heat2colourG(temperature);
    let heatB = heat2colourB(temperature);
    let heatA = 255;
    let greyscaleFire = 1;
    if (temperature < 5000) {
      const normalAmt = gaussLerp(temperature, 1000, 3000);
      heatR = lerp(heatR, 255, normalAmt);
      heatG = lerp(heatG, 255, normalAmt);
      heatB = lerp(heatB, 255, normalAmt);
      heatA -= gaussLerp(temperature, -5000, 5000) * 128;
      greyscaleFire -= normalAmt;
    }
    if (temperature > 40000) {
      const purpleAmt = temperature < lerp(40000, 200000, 0.5) ? gaussLerp(temperature, 40000, 200000) : 1;
      heatR = lerp(heatR, 255, purpleAmt);
    }
    if (temperature > 200000 && temperature < 500000) {
      const sparkleAmt = gaussLerp(temperature, 200000, 500000);
      this.fireOverlays.push({ icon: "icons/effects/effects", state: "shieldsparkles", alpha: Math.round(sparkleAmt * 255), layer: 1 });
    }
    if (temperature > 400000 && temperature < 1500000) this.fireOverlays.push({ icon: "icons/effects/fire", state: "overcharged", layer: 2 });
    if (temperature > 4500000) {
      const fusionAmt = temperature < lerp(4500000, 12000000, 0.5) ? gaussLerp(temperature, 4500000, 12000000) : 1;
      heatR = lerp(heatR, 150, fusionAmt);
      heatG = lerp(heatG, 150, fusionAmt);
      heatB = lerp(heatB, 150, fusionAmt);
      this.fireOverlays.push({ icon: "icons/effects/atmospherics", state: "fusion_gas", alpha: Math.round(fusionAmt * 255), layer: 3 });
      this.fireOverlays.push({ icon: "icons/mob/screen_gen", state: "druggy", alpha: Math.round(fusionAmt * 255), layer: 4 });
    }
    this.lightColor = `#${hex2(lerp(250, heatR, greyscaleFire))}${hex2(lerp(160, heatG, greyscaleFire))}${hex2(lerp(25, heatB, greyscaleFire))}`;
    heatR /= 255;
    heatG /= 255;
    heatB /= 255;
    // The original sets a full colour matrix. The client multiplies by a single colour, so this is that matrix
    // applied to white: each output channel is the sum of its column.
    const m = [
      lerp(0.3, 1, 1 - greyscaleFire) * heatR, 0.3 * heatG * greyscaleFire, 0.3 * heatB * greyscaleFire,
      0.59 * heatR * greyscaleFire, lerp(0.59, 1, 1 - greyscaleFire) * heatG, 0.59 * heatB * greyscaleFire,
      0.11 * heatR * greyscaleFire, 0.11 * heatG * greyscaleFire, lerp(0.11, 1, 1 - greyscaleFire) * heatB,
    ];
    this.color = `#${hex2((m[0] + m[3] + m[6]) * 255)}${hex2((m[1] + m[4] + m[7]) * 255)}${hex2((m[2] + m[5] + m[8]) * 255)}`;
    this.alpha = Math.round(heatA);
    this.updateIcon();
  }
  override buildOverlays() {
    return this.fireOverlays;
  }

  process() {
    if (this.justSpawned) {
      this.justSpawned = false;
      return;
    }
    const location = this.loc;
    if (!(location instanceof OpenTurf)) return void this.qdel();
    location.excitedGroup?.resetCooldowns();
    if (this.temperature < FIRE_MINIMUM_TEMPERATURE_TO_EXIST || this.volume <= 1) return void this.qdel();
    const air = location.air;
    const insufficient = (id: string) => !air || !(id in air.gases) || air.gases[id] < 0.5;
    if (!air || (insufficient("plasma") && insufficient("tritium")) || insufficient("o2")) return void this.qdel();
    this.performExposure();
    if (this.destroyed) return;
    if (this.bypassing) {
      this.iconState = "3";
      (location as OpenTurf & { burnTile?(): void }).burnTile?.();
      // Radiated heat can spread the fire
      if (air.temperature > FIRE_MINIMUM_TEMPERATURE_TO_SPREAD) {
        const radiated = air.temperature * FIRE_SPREAD_RADIOSITY_SCALE;
        for (const T of location.atmosAdjacentTurfs ?? []) if (T instanceof OpenTurf && !T.hotspot) hotspotExpose(T, radiated, CELL_VOLUME / 4);
      }
    } else this.iconState = this.volume > CELL_VOLUME * 0.4 ? "2" : "1";
    if (this.visualUpdateTick++ % 7 === 0) this.updateColor();
    if (this.temperature > location.maxFireTemperatureSustained) location.maxFireTemperatureSustained = this.temperature;
    if (location.heatCapacity && this.temperature > location.heatCapacity) location.toBeDestroyed = true;
    return true;
  }

  override destroy() {
    this.lightRange = 0;
    SSair.hotspots.delete(this);
    const T = this.loc;
    if (T instanceof OpenTurf && T.hotspot === this) T.hotspot = null;
    this.destroyTurf();
    super.destroy();
  }

  /** DestroyTurf(): a fire hot enough for long enough melts the floor */
  destroyTurf() {
    const T = this.loc;
    if (!(T instanceof Turf) || !T.toBeDestroyed || T.destroyed) return;
    const chance = T.heatCapacity ? (T.maxFireTemperatureSustained / T.heatCapacity) * 8 : 100;
    if (prob(chance)) T.melt();
    else {
      T.toBeDestroyed = false;
      T.maxFireTemperatureSustained = 0;
    }
  }

  override crossed(AM: Movable) {
    if (AM instanceof Living) AM.fireAct(this.temperature, this.volume);
  }
  override experiencePressureDifference() {}
}


/** /turf/temperature_expose(): a turf whose own temperature passes its heat capacity is marked to melt */
Turf.prototype.temperatureExpose = function (this: Turf) {
  if (this.temperature > this.heatCapacity) this.toBeDestroyed = true;
};

// ---- the subsystem ----

type AtmosMachine = { processAtmos(seconds: number): unknown; destroyed: boolean };
type Pipenet = { process(): unknown; destroyed?: boolean };

class AirSubsystem extends Subsystem {
  override name = "air";
  override wait = 500;
  override priority = 20;
  timesFired = 0;
  excitedGroups = new Set<ExcitedGroup>();
  activeTurfs = new Set<Turf>();
  /** GLOB.active_turfs_startlist: the turfs active once the roundstart differences settled, for the mapping verbs */
  activeTurfsStartlist: Turf[] = [];
  hotspots = new Set<Hotspot>();
  networks = new Set<Pipenet>();
  /** atmos_machinery: process_atmos() every air tick */
  atmosMachinery = new Set<AtmosMachine>();
  activeSuperConductivity = new Set<Turf>();
  highPressureDelta = new Set<OpenTurf>();
  mapLoading = true;
  queuedForActivation = new Set<Turf>();
  /** The active turfs still to process this fire, so turfs woken mid-fire are processed in the same fire */
  private currentrun: Turf[] = [];
  private currentrunSet = new Set<Turf>();
  private processingTurfs = false;

  /** setup_atmos_machinery() and setup_pipenets(), registered by the atmos machinery module */
  machinerySetup: (() => void)[] = [];

  override init() {
    this.mapLoading = false;
    for (const lvl of world.levels) for (const t of lvl.turfs) if (t) initTurfAir(t);
    this.setupAllturfs();
    for (const fn of this.machinerySetup) fn();
    // The map loader's queued_for_activation
    const queued = [...this.queuedForActivation];
    this.queuedForActivation.clear();
    for (const T of queued) this.addToActive(T);
  }

  /** setup_allturfs(): calculate adjacency, then settle any roundstart differences before the round begins */
  setupAllturfs() {
    const timesFired = ++this.timesFired;
    this.activeTurfs.clear();
    for (const lvl of world.levels) for (const T of lvl.turfs) {
      if (!T || T.blocksAir) continue;
      initializeAtmos(T, timesFired);
    }
    if (!this.activeTurfs.size) return;
    let turfsToCheck = [...this.activeTurfs] as OpenTurf[];
    do {
      const fresh: OpenTurf[] = [];
      for (const T of turfsToCheck) fresh.push(...resolveActiveGraph(T));
      for (const T of fresh) this.activeTurfs.add(T);
      turfsToCheck = fresh;
    } while (turfsToCheck.length);
    for (const EG of [...this.excitedGroups]) {
      EG.selfBreakdown(true);
      EG.dismantle();
    }
    // GLOB.active_turfs_startlist
    this.activeTurfsStartlist = [...this.activeTurfs];
  }

  override fire() {
    const timer = world.time;
    this.processPipenets();
    this.processAtmosMachinery();
    this.processActiveTurfs();
    this.processExcitedGroups();
    this.processHighPressureDelta();
    this.processHotspots();
    this.processSuperConductivity();
    this.timesFired++;
    void timer;
  }

  processPipenets() {
    for (const net of [...this.networks]) {
      if (!net || net.destroyed) this.networks.delete(net);
      else net.process();
    }
  }

  processAtmosMachinery() {
    const seconds = this.wait / 1000;
    for (const M of [...this.atmosMachinery]) {
      if (M.destroyed) {
        this.atmosMachinery.delete(M);
        continue;
      }
      try {
        if (M.processAtmos(seconds) === "PROCESS_KILL") this.atmosMachinery.delete(M);
      } catch (err) {
        this.atmosMachinery.delete(M);
        warn(`process_atmos() threw on ${String(M)}: ${(err as Error).message}`);
      }
    }
  }

  processActiveTurfs() {
    const fireCount = this.timesFired;
    this.currentrun = [...this.activeTurfs];
    this.currentrunSet = new Set(this.currentrun);
    this.processingTurfs = true;
    try {
      while (this.currentrun.length) {
        const T = this.currentrun.pop()!;
        if (!this.currentrunSet.delete(T)) continue;
        if (T.destroyed) {
          this.activeTurfs.delete(T);
          continue;
        }
        processCell(T, fireCount);
      }
    } finally {
      this.processingTurfs = false;
      this.currentrun = [];
      this.currentrunSet.clear();
    }
  }

  processExcitedGroups() {
    for (const EG of [...this.excitedGroups].reverse()) {
      if (!this.excitedGroups.has(EG)) continue;
      EG.breakdownCooldown++;
      EG.dismantleCooldown++;
      if (EG.breakdownCooldown >= EXCITED_GROUP_BREAKDOWN_CYCLES) EG.selfBreakdown();
      else if (EG.dismantleCooldown >= EXCITED_GROUP_DISMANTLE_CYCLES) EG.dismantle();
    }
  }

  processHighPressureDelta() {
    for (const T of [...this.highPressureDelta].reverse()) {
      this.highPressureDelta.delete(T);
      if (!T.destroyed) highPressureMovements(T);
      T.pressureDifference = 0;
    }
  }

  processHotspots() {
    for (const H of [...this.hotspots].reverse()) {
      if (H.destroyed) this.hotspots.delete(H);
      else H.process();
    }
  }

  processSuperConductivity() {
    for (const T of [...this.activeSuperConductivity].reverse()) {
      if (T.destroyed) this.activeSuperConductivity.delete(T);
      else superConduct(T);
    }
  }

  removeFromActive(T: Turf) {
    this.activeTurfs.delete(T);
    if (this.processingTurfs) this.currentrunSet.delete(T);
    if (T instanceof OpenTurf) {
      T.excited = false;
      T.excitedGroup?.garbageCollect();
    }
  }

  /** add_to_active(): wake a turf; with blockchanges its excited group is broken up. Closed turfs wake their neighbours */
  addToActive(T: Turf, blockchanges = true) {
    if (T instanceof OpenTurf && T.air) {
      T.excited = true;
      this.activeTurfs.add(T);
      if (this.processingTurfs && !this.currentrunSet.has(T)) {
        this.currentrun.push(T);
        this.currentrunSet.add(T);
      }
      if (blockchanges) T.excitedGroup?.garbageCollect();
    } else if (T instanceof OpenTurf) {
      // An open turf whose air hasn't been made yet (the original's are all initialised by now): wake it once it has
      this.queuedForActivation.add(T);
    } else if (this.initialized) {
      for (const S of T.atmosAdjacentTurfs ?? []) this.addToActive(S);
    } else if (this.mapLoading) {
      this.queuedForActivation.add(T);
    }
  }

  /** hotspot_expose() for callers that hold SSair */
  hotspotExpose(t: Turf, temperature: number, volume = CELL_VOLUME, soh = false) {
    hotspotExpose(t, temperature, volume, soh);
  }
}

/** turf/open/Initialize(): open turfs get air from their initial_gas_mix; space gets the immutable vacuum */
export function initTurfAir(t: Turf) {
  if (!(t instanceof OpenTurf)) return;
  if (t.blocksAir) {
    t.air = undefined;
    return;
  }
  if (t instanceof Space) {
    t.air = new SpaceGasMixture();
    return;
  }
  t.air = new TurfGasMixture();
  copyFromTurf(t.air, t);
  // Woken before it had air: activate it now
  if (SSair.queuedForActivation.delete(t) && SSair.initialized) SSair.addToActive(t);
}

/** Initalize_Atmos(): adjacency, and whether this tile starts out active */
function initializeAtmos(T: Turf, timesFired: number) {
  if (T instanceof Space || !(T instanceof OpenTurf) || !T.air) {
    if (!(T instanceof Space)) immediateCalculateAdjacentTurfs(T);
    return;
  }
  T.excited = false;
  updateVisuals(T);
  T.currentCycle = timesFired;
  immediateCalculateAdjacentTurfs(T);
  for (const enemy of T.atmosAdjacentTurfs ?? []) {
    if (!T.excited && T.air.compare(returnAir(enemy))) {
      T.excited = true;
      SSair.activeTurfs.add(T);
    }
  }
}

/** resolve_active_graph(): roundstart, pull every turf connected to an active one into its excited group */
function resolveActiveGraph(T: OpenTurf): OpenTurf[] {
  const out: OpenTurf[] = [];
  if (T instanceof Space || T.blocksAir || !T.air) return out;
  let EG = T.excitedGroup;
  if (!EG) {
    EG = new ExcitedGroup();
    EG.addTurf(T);
  }
  for (const ET of (T.atmosAdjacentTurfs ?? []) as Set<OpenTurf>) {
    if (ET.blocksAir || !ET.air) continue;
    const etEG = ET.excitedGroup;
    if (etEG) {
      if (etEG !== EG) {
        EG.mergeGroups(etEG);
        EG = T.excitedGroup!;
      }
    } else EG.addTurf(ET);
    if (!ET.excited) {
      ET.excited = true;
      out.push(ET);
    }
  }
  return out;
}

export const SSair = Master.add(new AirSubsystem());

/** Assimilate_Air(): a new open turf takes the average of the air around it */
function assimilateAir(T: OpenTurf) {
  const adj = T.atmosAdjacentTurfs;
  const count = adj?.size ?? 0;
  if (T.blocksAir || !count || !T.air) return;
  const total = new GasMixture();
  for (const S of adj!) {
    const sAir = S instanceof OpenTurf ? S.air : null;
    if (!sAir) continue;
    for (const id in sAir.gases) total.gases[id] = (total.gases[id] ?? 0) + sAir.gases[id];
    total.temperature += sAir.temperature;
  }
  T.air.copyFrom(total);
  for (const id in T.air.gases) T.air.gases[id] /= count;
  T.air.temperature /= count;
  SSair.addToActive(T);
}


// ChangeTurf(): the new turf gets air from its type, keeps the old air with INHERIT_AIR, and otherwise averages its
// neighbours' air (AfterChange). The old turf's neighbours are woken up.
world.events.on("turfChanged", (fresh: Turf, old: Turf, flags = 0) => {
  if (old instanceof OpenTurf) {
    if (old.hotspot && !old.hotspot.destroyed) old.hotspot.qdel();
    SSair.removeFromActive(old);
    for (const T of old.atmosAdjacentTurfs ?? []) {
      T.atmosAdjacentTurfs?.delete(old);
      SSair.addToActive(T);
    }
  }
  SSair.activeSuperConductivity.delete(old);
  initTurfAir(fresh);
  if (!SSair.initialized) return;
  immediateCalculateAdjacentTurfs(fresh);
  if (!(fresh instanceof OpenTurf)) return;
  const stashed = old instanceof OpenTurf ? old.air : undefined;
  if (flags & ChangeTurfFlag.InheritAir && stashed) {
    if (!(fresh.air instanceof SpaceGasMixture)) fresh.air?.copyFrom(stashed);
    SSair.addToActive(fresh);
  } else if (!(flags & (ChangeTurfFlag.IgnoreAir | ChangeTurfFlag.InheritAir))) assimilateAir(fresh);
  updateVisuals(fresh);
});

export function environmentTemperature(t: Turf | null): number {
  if (!t) return T20C;
  return returnAir(t).temperature;
}

// ---- reaction side effects on turfs ----
gasHooks.isTurf = (h) => h instanceof Turf;
gasHooks.hotspotExpose = (location, temperature, volume) => hotspotExpose(location as Turf, temperature, volume);
gasHooks.temperatureExpose = (location, air, temperature, volume) => {
  const T = location as Turf;
  for (const item of [...T.contents]) if (!item.destroyed) item.temperatureExpose(air, temperature, volume);
  T.temperatureExpose(air, temperature, volume);
};
/** turf/open/freon_gas_act(): water vapour freezes over the tile and anything cold enough on it */
gasHooks.freonAct = (location) => {
  const T = location as OpenTurf;
  if (!(T instanceof OpenTurf)) return false;
  for (const I of T.contents) {
    if (!I.isType("/obj")) continue;
    const O = I as Atom & { resistanceFlags?: number; makeFrozenVisual?(): void };
    if ((O.resistanceFlags ?? 0) & 128) return false;
    O.makeFrozenVisual?.();
  }
  for (const L of T.contents) if (L instanceof Living && L.bodytemperature <= 50) world.events.emit("freonFreeze", L);
  T.makeSlippery(TurfWet.Permafrost, 5000);
  return true;
};
/** turf/open/water_vapor_gas_act(): water vapour wets the floor and washes it */
gasHooks.waterVaporAct = (location) => {
  const T = location as OpenTurf;
  if (!(T instanceof OpenTurf)) return false;
  T.makeSlippery(TurfWet.Water, 10000, 5000);
  for (const M of T.contents) if (M.isType("/mob/living/simple_animal/slime")) (M as Atom & { applyWater?(): void }).applyWater?.();
  world.events.emit("cleanAct", T, 2);
  for (const O of [...T.contents]) if (O.isType("/obj/effect/decal/cleanable")) O.qdel();
  return true;
};
gasHooks.locationOf = (holder) => {
  if (holder instanceof Turf) return holder;
  if (holder && typeof holder === "object" && "getTurf" in holder) return (holder as Atom).getTurf();
  return null;
};

registerType("/obj/effect/hotspot", Hotspot);

// hotspot_expose() for the effects that can't import this module (they're what its fires are built on)
world.events.on("hotspotExpose", (t: Turf, exposedTemperature: number, exposedVolume: number, soh = false) => hotspotExpose(t, exposedTemperature, exposedVolume, soh));
