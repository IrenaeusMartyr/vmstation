// SSair. Every open turf has a gas mixture, active turfs share with their neighbours a couple
// times a second until things even out, then go to sleep. this is LINDA-lite: same idea as the original
// (active turfs, sharing, space as an infinite sink, spacewind, fires) without excited groups. Superconduction is
// here too: once a tile's air gets hot enough, heat creeps through windows and floors and radiates off to space
import { dirTo, turnAround, CARDINALS } from "@vmstation/shared";
import { Subsystem, Master } from "../../controllers/master";
import { world } from "../../engine/world";
import { initial } from "../../engine/typetree";
import type { Turf } from "../../engine/turf";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { OpenTurf, Space } from "../turfs/turfs";
import { GasMixture, MINIMUM_MOLES_DELTA_TO_MOVE, FIRE_MINIMUM_TEMPERATURE_TO_EXIST, T20C, T0C, TCMB, HEAT_CAPACITY_VACUUM, MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER, MOLES_CELLSTANDARD } from "./gas";
import { resolvedVars } from "../../engine/typetree";

const MINIMUM_TEMPERATURE_FOR_SUPERCONDUCTION = T20C + 10;
const MINIMUM_TEMPERATURE_START_SUPERCONDUCTION = T20C + 200;
const WINDOW_HEAT_TRANSFER_COEFFICIENT = 0.1;
/** compared against an open tile's heat capacity for superconductivity */
const M_CELL_WITH_RATIO = MOLES_CELLSTANDARD * 0.005;
/** thermal_conductivity and heat_capacity, from the turf's type */
const thermalCache = new Map<string, { conductivity: number; heatCapacity: number }>();
export function thermalProps(t: Turf) {
  let p = thermalCache.get(t.type);
  if (!p) {
    const v = resolvedVars(t.type);
    p = { conductivity: Number(v.thermalConductivity ?? 0.05), heatCapacity: Number(v.heatCapacity ?? 1) };
    thermalCache.set(t.type, p);
  }
  return p;
}
/** The turf's own (solid) temperature, which floors and walls keep apart from any air on them */
const solidTemps = new WeakMap<Turf, number>();
export function solidTemperature(t: Turf) {
  return solidTemps.get(t) ?? (t instanceof Space ? TCMB : Number(resolvedVars(t.type).temperature ?? T20C));
}
export function setSolidTemperature(t: Turf, v: number) {
  solidTemps.set(t, v);
}
import { Living } from "../mobs/living";
import { prob } from "../util";
import { Trait } from "../../engine/traits";
import { warn } from "../../log";

/** turfs that have air: open turfs that aren't space */
export function airOf(t: Turf | null | undefined): GasMixture | null {
  if (!t || !(t instanceof OpenTurf) || t instanceof Space) return null;
  return (t as AirTurf).air ?? null;
}

type AirTurf = OpenTurf;

/** The original CanAtmosPass var, straight from the typetree (it keeps its capital C there, so applyVars never
 * put it on a field and fans/foamed metal/etc used to let air straight through). Cached per type */
const atmosPassCache = new Map<string, number | undefined>();
function typeAtmosPass(type: string): number | undefined {
  if (!atmosPassCache.has(type)) {
    const v = initial(type, "CanAtmosPass");
    atmosPassCache.set(type, typeof v === "number" ? v : undefined);
  }
  return atmosPassCache.get(type);
}

/** Does this atom stop air going from its turf in direction `dir`? */
function blocksAir(thing: Atom, dir: number): boolean {
  const t = thing as any;
  // Windows and windoors only block the edge they're on
  if (t.flagsBorder && t.density) return !t.fulltile ? t.dir === dir : true;
  const pass = t.canAtmosPass ?? typeAtmosPass(thing.type);
  if (pass === 0) return true;
  if (pass === -2) return !!thing.density; // ATMOS_PASS_DENSITY
  if (pass === -1) return typeof t.atmosBlocks === "function" ? t.atmosBlocks(dir) : false;
  return false;
}

/** Can air flow from a to its neighbour b */
export function atmosCanPass(a: Turf, b: Turf): boolean {
  if (a.density || b.density || a.blocksAir || b.blocksAir) return false;
  const d = dirTo(a.x, a.y, b.x, b.y);
  for (const c of a.contents) if (blocksAir(c, d)) return false;
  const back = turnAround(d);
  for (const c of b.contents) if (blocksAir(c, back)) return false;
  return true;
}

class AirSubsystem extends Subsystem {
  override name = "air";
  override wait = 5; // Twice a second
  override priority = 20;
  active = new Set<AirTurf>();
  hotspots = new Set<AirTurf>();
  cycle = 0;
  /** turfs that need their adjacency rebuilt */
  dirty = new Set<Turf>();
  /** active_super_conductivity: turfs passing heat to their neighbours through things air can't cross */
  superconductivity = new Set<Turf>();
  /** SSair.atmos_machinery: process_atmos() every air tick (the supermatter) */
  atmosMachinery = new Set<{ processAtmos(): unknown; destroyed: boolean }>();

  override init() {
    // Give every open turf its air from the original initial_gas_mix
    for (const lvl of world.levels) {
      for (const t of lvl.turfs) {
        if (!t) continue;
        this.setupTurf(t as AirTurf);
      }
    }
    // Anything next to space or a breach starts active so leaky maps vent like they should
    for (const lvl of world.levels) {
      for (const t of lvl.turfs) {
        const at = t as AirTurf | null;
        if (!at?.air) continue;
        for (const n of this.adjacent(at)) {
          const na = airOf(n);
          if (n instanceof Space || (na && Math.abs(na.pressure() - at.air.pressure()) > 1)) {
            this.active.add(at);
            break;
          }
        }
      }
    }
  }

  setupTurf(t: Turf) {
    if (!(t instanceof OpenTurf) || t instanceof Space) {
      if (t instanceof OpenTurf) t.air = undefined;
      return;
    }
    let mix = (t as any).initialGasMix as string | undefined;
    // The original used defines for planet air. Lavaland is thin and warm, icebox would go here too
    if (mix === "LAVALAND_ATMOS" || mix === "LAVALAND_DEFAULT_ATMOS") mix = "o2=14;n2=23;TEMP=300";
    t.air = GasMixture.parse(mix || "o2=22;n2=82;TEMP=293.15");
    (t as any).planetMix = (t as any).planetaryAtmos ? mix : null;
    t.atmosAdj = undefined;
  }

  /** Something changed (door opened, wall built). Rebuild adjacency and wake up the area */
  update(t: Turf) {
    this.dirty.add(t);
    for (const n of world.neighbours(t)) this.dirty.add(n);
  }

  adjacent(t: AirTurf): Turf[] {
    if (t.atmosAdj) return t.atmosAdj;
    const out: Turf[] = [];
    for (const d of CARDINALS) {
      const n = t.getStep(d);
      if (n && atmosCanPass(t, n)) out.push(n);
    }
    t.atmosAdj = out;
    return out;
  }

  override fire() {
    this.cycle++;
    for (const m of [...this.atmosMachinery]) {
      if (m.destroyed) {
        this.atmosMachinery.delete(m);
        continue;
      }
      try {
        if (m.processAtmos() === "PROCESS_KILL") this.atmosMachinery.delete(m);
      } catch (err) {
        this.atmosMachinery.delete(m);
        warn(`process_atmos() threw on ${String(m)}: ${(err as Error).message}`);
      }
    }
    for (const t of this.dirty) {
      const at = t as AirTurf;
      at.atmosAdj = undefined;
      if (at.air) this.active.add(at);
    }
    this.dirty.clear();
    const done = new Set<AirTurf>();
    for (const t of [...this.active]) {
      if (t.destroyed || !t.air) {
        this.active.delete(t);
        continue;
      }
      let moved = 0;
      let maxDp = 0;
      const adj = this.adjacent(t);
      for (const n of adj) {
        const nt = n as AirTurf;
        if (done.has(nt)) continue;
        if (n instanceof Space) {
          moved += t.air.shareWithSpace(0.25);
          maxDp = Math.max(maxDp, t.air.pressure());
          this.spacewind(t, n, t.air.pressure());
          continue;
        }
        if (!nt.air) continue;
        const dp = t.air.pressure() - nt.air.pressure();
        const m = t.air.share(nt.air, 1 / (adj.length + 1));
        if (m > MINIMUM_MOLES_DELTA_TO_MOVE || Math.abs(t.air.temperature - nt.air.temperature) > 4) {
          moved += m;
          this.active.add(nt);
        }
        if (Math.abs(dp) > 15) dp > 0 ? this.spacewind(t, n, dp) : this.spacewind(n, t, -dp);
        maxDp = Math.max(maxDp, Math.abs(dp));
      }
      done.add(t);
      // Planetary turfs (lavaland) slowly go back to the planet's air, the original planetary_atmos
      const planet = (t as any).planetMix as string | null;
      if (planet) {
        const want = GasMixture.parse(planet);
        for (const k of new Set([...Object.keys(want.gases), ...Object.keys(t.air.gases)])) t.air.set(k, t.air.get(k) + (want.get(k) - t.air.get(k)) * 0.2);
        t.air.temperature += (want.temperature - t.air.temperature) * 0.2;
      }
      if (t.air.react()) {
        moved += 1;
        this.hotspots.add(t);
        // reactions.dm: let the floor know a fire is happening
        if (t.air.temperature > FIRE_MINIMUM_TEMPERATURE_TO_EXIST) for (const c of [...t.contents]) if (!c.destroyed) c.temperatureExpose(t.air, t.air.temperature, 2500);
      }
      this.updateGasOverlay(t);
      // hot enough to start heating its surroundings
      if (t.air.temperature > MINIMUM_TEMPERATURE_START_SUPERCONDUCTION) this.considerSuperconductivity(t, true);
      if (moved < MINIMUM_MOLES_DELTA_TO_MOVE && maxDp < 1) this.active.delete(t);
    }
    this.processHotspots();
    this.processSuperconductivity();
  }

  // ---- superconductivity (LINDA_turf_tile.dm) ----
  /** consider_superconductivity() */
  considerSuperconductivity(t: Turf, starting = false): boolean {
    const { conductivity } = thermalProps(t);
    if (!conductivity) return false;
    const threshold = starting ? MINIMUM_TEMPERATURE_START_SUPERCONDUCTION : MINIMUM_TEMPERATURE_FOR_SUPERCONDUCTION;
    const air = airOf(t);
    if (air) {
      if (air.temperature < threshold || air.heatCapacity() < M_CELL_WITH_RATIO) return false;
    } else if (t instanceof Space || solidTemperature(t) < threshold) return false;
    this.superconductivity.add(t);
    return true;
  }
  processSuperconductivity() {
    for (const t of [...this.superconductivity]) {
      if (t.destroyed) {
        this.superconductivity.delete(t);
        continue;
      }
      this.superConduct(t);
    }
  }
  /** super_conduct(): share with every neighbour air can't reach, radiate to space, then settle with our own air */
  superConduct(t: Turf) {
    const air = airOf(t);
    const adj = air ? this.adjacent(t as AirTurf) : [];
    for (const d of CARDINALS) {
      const n = t.getStep(d);
      if (!n || (air && adj.includes(n))) continue;
      if (!thermalProps(n).conductivity) continue;
      this.neighborConductWithSrc(n, t);
      this.considerSuperconductivity(n);
    }
    this.radiateToSpace(t);
    // finish_superconduction(): an open tile's floor and air even out, and it stops once it cools down
    const { conductivity, heatCapacity } = thermalProps(t);
    if (air) setSolidTemperature(t, air.temperatureShareSolid(conductivity, solidTemperature(t), heatCapacity));
    if ((air ? air.temperature : solidTemperature(t)) < MINIMUM_TEMPERATURE_FOR_SUPERCONDUCTION) this.superconductivity.delete(t);
  }
  /** neighbor_conduct_with_src() */
  neighborConductWithSrc(n: Turf, src: Turf) {
    const nAir = airOf(n);
    const sAir = airOf(src);
    if (nAir) {
      // both open (a window between them), or our heat warming its air from a solid
      if (sAir) nAir.conduct(sAir, WINDOW_HEAT_TRANSFER_COEFFICIENT);
      else {
        const p = thermalProps(src);
        setSolidTemperature(src, nAir.temperatureShareSolid(p.conductivity, solidTemperature(src), p.heatCapacity));
      }
      this.active.add(n as AirTurf);
      return;
    }
    if (n instanceof Space) {
      // space past a window: the room bleeds heat out into the void
      if (sAir) sAir.temperatureShareSolid(WINDOW_HEAT_TRANSFER_COEFFICIENT, TCMB, HEAT_CAPACITY_VACUUM);
      return;
    }
    const np = thermalProps(n);
    if (sAir) setSolidTemperature(n, sAir.temperatureShareSolid(np.conductivity, solidTemperature(n), np.heatCapacity));
    else {
      // share_temperature_mutual_solid()
      const sp = thermalProps(src);
      const dt = solidTemperature(n) - solidTemperature(src);
      if (Math.abs(dt) > MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER && np.heatCapacity && sp.heatCapacity) {
        const heat = (np.conductivity * dt * (np.heatCapacity * sp.heatCapacity)) / (np.heatCapacity + sp.heatCapacity);
        setSolidTemperature(n, solidTemperature(n) - heat / np.heatCapacity);
        setSolidTemperature(src, solidTemperature(src) + heat / sp.heatCapacity);
      }
    }
    // a hot wall can catch (plasma walls)
    n.temperatureExpose(null, solidTemperature(n), 0);
  }
  /** radiate_to_spess() */
  radiateToSpace(t: Turf) {
    const temp = solidTemperature(t);
    if (temp <= T0C) return;
    const { conductivity, heatCapacity } = thermalProps(t);
    const dt = temp - TCMB;
    if (heatCapacity > 0 && Math.abs(dt) > MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER) {
      const heat = conductivity * dt * ((heatCapacity * HEAT_CAPACITY_VACUUM) / (heatCapacity + HEAT_CAPACITY_VACUUM));
      setSolidTemperature(t, temp - heat / heatCapacity);
    }
  }

  /** Gas pushes stuff from high pressure to low pressure. The reason the hallway is full of toolboxes */
  spacewind(from: Turf, to: Turf, dp: number) {
    if (dp < 15) return;
    for (const thing of [...from.contents] as Movable[]) {
      if (thing.anchored || !(thing as any).setLoc || thing.throwing) continue;
      const resist = (thing as any).pressureResistance ?? 5;
      if (dp < resist) continue;
      if (thing instanceof Living) {
        if ((thing as any).slots?.shoes?.noslip || thing.buckledTo || thing.hasTrait(Trait.NegatesGravity)) continue;
        // Only big pressure differences sweep people off their feet
        if (dp > 60 && prob(Math.min(100, dp / 4))) {
          if (!thing.lying) thing.toChat("<span class='danger'>You are blown away by the rushing air!</span>");
          thing.glideMs = 100;
          if (!to.blockerFor(thing, from)) thing.setLoc(to, true);
          if (dp > 100) thing.knockdown(20);
        }
        continue;
      }
      if (prob(Math.min(100, (dp - resist) * 2))) {
        thing.glideMs = 100;
        if (!to.blockerFor(thing, from)) thing.setLoc(to, true);
      }
    }
  }

  updateGasOverlay(t: AirTurf) {
    const vis = t.air!.visibleGases();
    const key = vis.join(",");
    if (key === (t.gasOverlay ?? []).join(",")) return;
    t.gasOverlay = vis;
    t.updateIcon();
  }

  /** Hot gas = fire. Fires burn stuff and people on the tile */
  processHotspots() {
    for (const t of [...this.hotspots]) {
      const air = t.air;
      if (!air || t.destroyed || air.temperature < FIRE_MINIMUM_TEMPERATURE_TO_EXIST || air.get("o2") < 0.5) {
        this.hotspots.delete(t);
        if (t.hotspot) {
          t.hotspot.qdel();
          t.hotspot = null;
        }
        continue;
      }
      if (!t.hotspot || t.hotspot.destroyed) t.hotspot = world.spawn("/obj/effect/hotspot", t);
      for (const c of [...t.contents]) {
        if (c === t.hotspot) continue;
        c.fireAct(air.temperature, 2500);
      }
      // temperature_expose(): plasma floors catch
      t.temperatureExpose(air, air.temperature, 2500);
      if (!t.destroyed) (t as any).burnTile?.();
      // Spread to neighbours with plasma
      for (const n of this.adjacent(t)) {
        const na = airOf(n);
        if (na && na.get("plasma") > 0.5 && na.temperature < air.temperature) {
          na.temperature = Math.max(na.temperature, air.temperature * 0.9);
          this.active.add(n as AirTurf);
        }
      }
    }
  }

  /** Heat a spot up (welders, lighters, igniters). Starts fires if there's fuel */
  hotspotExpose(t: Turf, temp: number, volume = 5) {
    const air = airOf(t);
    if (!air) return;
    if (air.get("plasma") < 0.5 || air.get("o2") < 0.5) return;
    if (temp > air.temperature) {
      const portion = air.remove(air.totalMoles() * Math.min(1, volume / 2500) * 10);
      portion.temperature = Math.max(portion.temperature, temp);
      air.merge(portion);
    }
    this.active.add(t as AirTurf);
  }
}

export const SSair = Master.add(new AirSubsystem());

/** Wake up air around something that changed (call from doors, windows, walls) */
export function airUpdate(a: Atom) {
  const t = a.getTurf();
  if (t) SSair.update(t);
}

// new turfs (from changeTurf) get fresh air, and wake up their neighbours so space rushes in
world.events.on("turfChanged", (fresh: Turf, old: Turf) => {
  const oldAir = airOf(old);
  SSair.setupTurf(fresh as AirTurf);
  const fa = (fresh as AirTurf).air;
  // Building a floor over space doesn't magic up air. It starts as vacuum (or keeps the old air)
  if (fa) {
    if (oldAir) {
      fa.gases = { ...oldAir.gases };
      fa.temperature = oldAir.temperature;
    } else if (old instanceof Space) {
      fa.gases = {};
      fa.temperature = 2.7;
    }
  }
  SSair.update(fresh);
});

export function environmentTemperature(t: Turf | null): number {
  return airOf(t)?.temperature ?? (t instanceof Space ? 2.7 : T20C);
}
