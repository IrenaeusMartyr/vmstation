// Gas mixtures and gas reactions, from modules/atmospherics/gasmixtures (gas_types.dm, gas_mixture.dm,
// immutable_mixtures.dm, reactions.dm) with the constants from __DEFINES/atmospherics.dm and reactions.dm.
// A mixture keeps moles per gas id plus the archived values LINDA shares from, a temperature and a volume.
// Reactions are keyed by their rarest required gas and checked in priority order; hyper-noblium stops them all.
// Side effects a reaction has on the world (fires, freezing water, radiation, research points) go through
// gasHooks, which the air subsystem and friends fill in.

export const R_IDEAL_GAS_EQUATION = 8.31;
export const ONE_ATMOSPHERE = 101.325;
export const TCMB = 2.7;
export const TCRYO = 225;
export const T0C = 273.15;
/** what max_heat_protection_temperature is set to for firesuit quality suits and helmets. MUST NOT BE 0. */
export const FIRE_IMMUNITY_MAX_TEMP_PROTECT = 35000;
export const T20C = 293.15;
export const CELL_VOLUME = 2500;
export const BREATH_VOLUME = 0.5;
export const MOLES_CELLSTANDARD = (ONE_ATMOSPHERE * CELL_VOLUME) / (T20C * R_IDEAL_GAS_EQUATION);
export const M_CELL_WITH_RATIO = MOLES_CELLSTANDARD * 0.005;
export const O2STANDARD = 0.21;
export const N2STANDARD = 0.79;
export const MOLES_O2STANDARD = MOLES_CELLSTANDARD * O2STANDARD;
export const MOLES_N2STANDARD = MOLES_CELLSTANDARD * N2STANDARD;
export const EXCITED_GROUP_BREAKDOWN_CYCLES = 4;
export const EXCITED_GROUP_DISMANTLE_CYCLES = 16;
export const MINIMUM_AIR_RATIO_TO_SUSPEND = 0.1;
export const MINIMUM_AIR_RATIO_TO_MOVE = 0.001;
export const MINIMUM_AIR_TO_SUSPEND = MOLES_CELLSTANDARD * MINIMUM_AIR_RATIO_TO_SUSPEND;
export const MINIMUM_MOLES_DELTA_TO_MOVE = MOLES_CELLSTANDARD * MINIMUM_AIR_RATIO_TO_MOVE;
export const MINIMUM_TEMPERATURE_TO_MOVE = T20C + 100;
export const MINIMUM_TEMPERATURE_DELTA_TO_SUSPEND = 4;
export const MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER = 0.5;
export const MINIMUM_TEMPERATURE_FOR_SUPERCONDUCTION = T20C + 10;
export const MINIMUM_TEMPERATURE_START_SUPERCONDUCTION = T20C + 200;
export const WALL_HEAT_TRANSFER_COEFFICIENT = 0.0;
export const OPEN_HEAT_TRANSFER_COEFFICIENT = 0.4;
export const WINDOW_HEAT_TRANSFER_COEFFICIENT = 0.1;
export const HEAT_CAPACITY_VACUUM = 7000;
export const FIRE_MINIMUM_TEMPERATURE_TO_SPREAD = 150 + T0C;
export const FIRE_MINIMUM_TEMPERATURE_TO_EXIST = 100 + T0C;
export const FIRE_SPREAD_RADIOSITY_SCALE = 0.85;
export const FIRE_GROWTH_RATE = 40000;
export const PLASMA_MINIMUM_BURN_TEMPERATURE = 100 + T0C;
export const PLASMA_UPPER_TEMPERATURE = 1370 + T0C;
export const PLASMA_OXYGEN_FULLBURN = 10;
export const MOLES_GAS_VISIBLE = 0.25;
export const FACTOR_GAS_VISIBLE_MAX = 20;
export const MOLES_GAS_VISIBLE_STEP = 0.25;
export const MINIMUM_HEAT_CAPACITY = 0.0003;
export const MINIMUM_MOLE_COUNT = 0.01;
export const HAZARD_HIGH_PRESSURE = 550;
export const WARNING_HIGH_PRESSURE = 325;
export const WARNING_LOW_PRESSURE = 50;
export const HAZARD_LOW_PRESSURE = 20;
export const MAX_OUTPUT_PRESSURE = 4500;
export const MAX_TRANSFER_RATE = 200;
export const VOLUME_PUMP_LEAK_AMOUNT = 0.1;
// reactions.dm
export const OXYGEN_BURN_RATE_BASE = 1.4;
export const PLASMA_BURN_RATE_DELTA = 9;
export const PLASMA_MINIMUM_OXYGEN_NEEDED = 2;
export const PLASMA_MINIMUM_OXYGEN_PLASMA_RATIO = 30;
export const FIRE_CARBON_ENERGY_RELEASED = 100000;
export const FIRE_HYDROGEN_ENERGY_RELEASED = 280000;
export const FIRE_PLASMA_ENERGY_RELEASED = 3000000;
export const WATER_VAPOR_FREEZE = 200;
export const N2O_DECOMPOSITION_MIN_ENERGY = 1400;
export const N2O_DECOMPOSITION_ENERGY_RELEASED = 200000;
export const NITRYL_FORMATION_ENERGY = 100000;
export const TRITIUM_BURN_OXY_FACTOR = 100;
export const TRITIUM_BURN_TRIT_FACTOR = 10;
export const TRITIUM_BURN_RADIOACTIVITY_FACTOR = 50000;
export const TRITIUM_MINIMUM_RADIATION_ENERGY = 0.1;
export const MINIMUM_TRIT_OXYBURN_ENERGY = 2000000;
export const SUPER_SATURATION_THRESHOLD = 96;
export const STIMULUM_HEAT_SCALE = 100000;
export const STIMULUM_FIRST_RISE = 0.65;
export const STIMULUM_FIRST_DROP = 0.065;
export const STIMULUM_SECOND_RISE = 0.0009;
export const STIMULUM_ABSOLUTE_DROP = 0.00000335;
export const REACTION_OPPRESSION_THRESHOLD = 5;
export const NOBLIUM_FORMATION_ENERGY = 2e9;
export const STIM_BALL_GAS_AMOUNT = 5;
export const NOBLIUM_RESEARCH_AMOUNT = 1000;
export const BZ_RESEARCH_SCALE = 4;
export const MIASMA_RESEARCH_AMOUNT = 40;
export const STIMULUM_RESEARCH_AMOUNT = 50;
export const FUSION_ENERGY_THRESHOLD = 3e9;
export const FUSION_MOLE_THRESHOLD = 250;
export const FUSION_TRITIUM_CONVERSION_COEFFICIENT = 1e-10;
export const INSTABILITY_GAS_POWER_FACTOR = 0.003;
export const FUSION_TRITIUM_MOLES_USED = 1;
export const PLASMA_BINDING_ENERGY = 20000000;
export const TOROID_VOLUME_BREAKEVEN = 1000;
export const FUSION_TEMPERATURE_THRESHOLD = 10000;
export const PARTICLE_CHANCE_CONSTANT = -20000000;
export const FUSION_RAD_MAX = 2000;
export const FUSION_RAD_COEFFICIENT = -1000;
export const FUSION_INSTABILITY_ENDOTHERMALITY = 2;
export const NO_REACTION = 0;
export const REACTING = 1;
export const STOP_REACTIONS = 2;

/** QUANTIZE(): round to 1e-7 to catch most rounding errors */
export const THERMAL_ENERGY = (gas: { thermalEnergy(): number }) => gas.thermalEnergy();
export const QUANTIZE = (v: number) => Math.round(v / 1e-7) * 1e-7;

// ---- gas_types.dm ----
export interface GasDef {
  id: string;
  path: string;
  name: string;
  specificHeat: number;
  overlay?: string;
  molesVisible?: number;
  dangerous: boolean;
  fusionPower: number;
  rarity: number;
}
export const GASES: Record<string, GasDef> = {
  o2: { id: "o2", path: "/datum/gas/oxygen", name: "Oxygen", specificHeat: 20, dangerous: false, fusionPower: 0, rarity: 900 },
  n2: { id: "n2", path: "/datum/gas/nitrogen", name: "Nitrogen", specificHeat: 20, dangerous: false, fusionPower: 0, rarity: 1000 },
  co2: { id: "co2", path: "/datum/gas/carbon_dioxide", name: "Carbon Dioxide", specificHeat: 30, dangerous: false, fusionPower: 0, rarity: 700 },
  plasma: { id: "plasma", path: "/datum/gas/plasma", name: "Plasma", specificHeat: 200, overlay: "plasma", molesVisible: MOLES_GAS_VISIBLE, dangerous: true, fusionPower: 0, rarity: 800 },
  water_vapor: { id: "water_vapor", path: "/datum/gas/water_vapor", name: "Water Vapor", specificHeat: 40, overlay: "water_vapor", molesVisible: MOLES_GAS_VISIBLE, dangerous: false, fusionPower: 8, rarity: 500 },
  nob: { id: "nob", path: "/datum/gas/hypernoblium", name: "Hyper-noblium", specificHeat: 2000, overlay: "freon", molesVisible: MOLES_GAS_VISIBLE, dangerous: true, fusionPower: 0, rarity: 50 },
  n2o: { id: "n2o", path: "/datum/gas/nitrous_oxide", name: "Nitrous Oxide", specificHeat: 40, overlay: "nitrous_oxide", molesVisible: MOLES_GAS_VISIBLE * 2, dangerous: true, fusionPower: 10, rarity: 600 },
  no2: { id: "no2", path: "/datum/gas/nitryl", name: "Nitryl", specificHeat: 20, overlay: "nitryl", molesVisible: MOLES_GAS_VISIBLE, dangerous: true, fusionPower: 16, rarity: 100 },
  tritium: { id: "tritium", path: "/datum/gas/tritium", name: "Tritium", specificHeat: 10, overlay: "tritium", molesVisible: MOLES_GAS_VISIBLE, dangerous: true, fusionPower: 1, rarity: 300 },
  bz: { id: "bz", path: "/datum/gas/bz", name: "BZ", specificHeat: 20, dangerous: true, fusionPower: 8, rarity: 400 },
  stim: { id: "stim", path: "/datum/gas/stimulum", name: "Stimulum", specificHeat: 5, dangerous: false, fusionPower: 7, rarity: 1 },
  pluox: { id: "pluox", path: "/datum/gas/pluoxium", name: "Pluoxium", specificHeat: 80, dangerous: false, fusionPower: -10, rarity: 200 },
  miasma: { id: "miasma", path: "/datum/gas/miasma", name: "Miasma", specificHeat: 20, overlay: "miasma", molesVisible: MOLES_GAS_VISIBLE * 60, dangerous: false, fusionPower: 0, rarity: 250 },
};
/** Original gas datum path -> gas id */
export const GAS_PATHS: Record<string, string> = Object.fromEntries(Object.values(GASES).map((g) => [g.path, g.id]));
/** gas_id2path() the other way: an id or a datum path to the id */
export function gasId(idOrPath: string): string {
  return GAS_PATHS[idOrPath] ?? idOrPath;
}
const specificHeat = (id: string) => GASES[id]?.specificHeat ?? 0;

/** Things a reaction does to the world, filled in by the air subsystem and the modules that own them */
export const gasHooks = {
  /** hotspot_expose() on the turf the reaction is on */
  hotspotExpose: null as null | ((location: unknown, temperature: number, volume: number) => void),
  /** temperature_expose() on the turf and everything on it */
  temperatureExpose: null as null | ((location: unknown, air: GasMixture, temperature: number, volume: number) => void),
  /** freon_gas_act(): freezing water vapour; true if something froze */
  freonAct: null as null | ((location: unknown) => boolean),
  /** water_vapor_gas_act(): wet floor; true if it got wet */
  waterVaporAct: null as null | ((location: unknown) => boolean),
  radiationPulse: null as null | ((location: unknown, intensity: number) => void),
  fireNuclearParticle: null as null | ((location: unknown, angle?: number) => void),
  /** SSresearch.science_tech.add_point_type() */
  researchPoints: null as null | ((amount: number) => void),
  /** The turf a reaction in a pipeline happens on (a random member pipe's turf) */
  locationOf: null as null | ((holder: unknown) => unknown),
  isTurf: null as null | ((holder: unknown) => boolean),
};

export class GasMixture {
  /** moles of each gas by id */
  gases: Record<string, number> = {};
  /** archived moles, what sharing is calculated from */
  archived: Record<string, number> = {};
  temperature = 0;
  temperatureArchived = 0;
  volume = CELL_VOLUME;
  lastShare = 0;
  reactionResults: Record<string, number> = {};
  analyzerResults: Record<string, number> | null = null;
  /** gc_share: garbage collect the sharer after sharing (immutable mixtures) */
  gcShare = false;

  constructor(volume?: number) {
    if (volume !== undefined) this.volume = volume;
  }

  /** Parses initial_gas_mix strings like "o2=22;n2=82;TEMP=293.15" */
  static parse(str: string, volume?: number): GasMixture {
    const g = new GasMixture(volume);
    g.parseGasString(str);
    return g;
  }

  get(id: string) {
    return this.gases[id] ?? 0;
  }
  /** Set a gas's moles (ASSERT_GAS then set), cleaning it out if it's gone */
  set(id: string, moles: number) {
    this.gases[id] = moles;
    if (!(id in this.archived)) this.archived[id] = 0;
    if (QUANTIZE(moles) <= 0 && QUANTIZE(this.archived[id]) <= 0) {
      delete this.gases[id];
      delete this.archived[id];
    }
  }
  add(id: string, moles: number) {
    this.set(id, this.get(id) + moles);
  }
  /** assert_gas() */
  assertGas(id: string) {
    if (!(id in this.gases)) {
      this.gases[id] = 0;
      this.archived[id] = 0;
    }
  }
  /** garbage_collect(): drop empty gases (only those listed, if given) */
  garbageCollect(tocheck?: string[]) {
    for (const id of tocheck ?? Object.keys(this.gases)) {
      if (!(id in this.gases)) continue;
      if (QUANTIZE(this.gases[id]) <= 0 && QUANTIZE(this.archived[id] ?? 0) <= 0) {
        delete this.gases[id];
        delete this.archived[id];
      }
    }
  }
  heatCapacity(data: "moles" | "archive" = "moles") {
    const src = data === "moles" ? this.gases : this.archived;
    let c = 0;
    for (const id in this.gases) c += (src[id] ?? 0) * specificHeat(id);
    return c;
  }
  totalMoles() {
    let t = 0;
    for (const k in this.gases) t += this.gases[k];
    return t;
  }
  pressure() {
    if (this.volume <= 0) return 0;
    return (this.totalMoles() * R_IDEAL_GAS_EQUATION * this.temperature) / this.volume;
  }
  thermalEnergy() {
    return this.temperature * this.heatCapacity();
  }
  archive() {
    this.temperatureArchived = this.temperature;
    for (const id in this.gases) this.archived[id] = this.gases[id];
    return true;
  }
  /** merge(): all of the giver's gas into us, temperatures mixed by heat capacity */
  merge(giver: GasMixture | null) {
    if (!giver) return false;
    if (Math.abs(this.temperature - giver.temperature) > MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER) {
      const self = this.heatCapacity();
      const other = giver.heatCapacity();
      const combined = self + other;
      if (combined) this.temperature = (giver.temperature * other + this.temperature * self) / combined;
    }
    for (const id in giver.gases) {
      this.assertGas(id);
      this.gases[id] += giver.gases[id];
    }
    return true;
  }
  /** remove(): an amount of moles, proportionally. An empty mixture if there's nothing to take */
  remove(amount: number): GasMixture {
    const sum = this.totalMoles();
    amount = Math.min(amount, sum);
    const removed = this.emptyLike();
    removed.temperature = this.temperature;
    if (amount <= 0) return removed;
    for (const id in this.gases) {
      const m = QUANTIZE((this.gases[id] / sum) * amount);
      removed.gases[id] = m;
      removed.archived[id] = 0;
      this.gases[id] -= m;
    }
    this.garbageCollect();
    return removed;
  }
  removeRatio(ratio: number): GasMixture {
    const removed = this.emptyLike();
    removed.temperature = this.temperature;
    if (ratio <= 0) return removed;
    ratio = Math.min(ratio, 1);
    for (const id in this.gases) {
      const m = QUANTIZE(this.gases[id] * ratio);
      removed.gases[id] = m;
      removed.archived[id] = 0;
      this.gases[id] -= m;
    }
    this.garbageCollect();
    return removed;
  }
  /** A new mixture of the same kind (turf mixtures stay turf mixtures) */
  emptyLike(): GasMixture {
    const g = new (this.constructor as typeof GasMixture)();
    g.volume = this.volume;
    return g;
  }
  copy(): GasMixture {
    const g = this.emptyLike();
    g.temperature = this.temperature;
    for (const id in this.gases) {
      g.gases[id] = this.gases[id];
      g.archived[id] = 0;
    }
    return g;
  }
  copyFrom(sample: GasMixture) {
    this.temperature = sample.temperature;
    for (const id in sample.gases) {
      this.assertGas(id);
      this.gases[id] = sample.gases[id];
    }
    for (const id of Object.keys(this.gases)) if (!(id in sample.gases)) {
      delete this.gases[id];
      delete this.archived[id];
    }
    return true;
  }
  parseGasString(str: string) {
    str = preprocessGasString(str);
    this.gases = {};
    this.archived = {};
    for (const part of str.split(";")) {
      const [k, v] = part.split("=");
      if (!k || v === undefined) continue;
      if (k === "TEMP") this.temperature = Number(v);
      else {
        const id = gasId(k.trim());
        this.gases[id] = Number(v);
        this.archived[id] = 0;
      }
    }
    return true;
  }

  /** share(): LINDA's gas exchange with one neighbour, from archived values. Returns the pressure difference moved */
  share(sharer: GasMixture, atmosAdjacentTurfs = 4): number {
    const temperatureDelta = this.temperatureArchived - sharer.temperatureArchived;
    const absTemperatureDelta = Math.abs(temperatureDelta);
    let oldSelf = 0;
    let oldSharer = 0;
    if (absTemperatureDelta > MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER) {
      oldSelf = this.heatCapacity();
      oldSharer = sharer.heatCapacity();
    }
    let hcSelfToSharer = 0;
    let hcSharerToSelf = 0;
    let movedMoles = 0;
    let absMovedMoles = 0;
    const ourIds = Object.keys(this.gases);
    const theirIds = Object.keys(sharer.gases);
    for (const id of theirIds) if (!(id in this.gases)) {
      this.gases[id] = 0;
      this.archived[id] = 0;
    }
    for (const id of Object.keys(this.gases)) {
      sharer.assertGas(id);
      const delta = QUANTIZE((this.archived[id] ?? 0) - (sharer.archived[id] ?? 0)) / (atmosAdjacentTurfs + 1);
      if (delta && absTemperatureDelta > MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER) {
        const ghc = delta * specificHeat(id);
        if (delta > 0) hcSelfToSharer += ghc;
        else hcSharerToSelf -= ghc;
      }
      this.gases[id] -= delta;
      sharer.gases[id] += delta;
      movedMoles += delta;
      absMovedMoles += Math.abs(delta);
    }
    this.lastShare = absMovedMoles;
    if (absTemperatureDelta > MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER) {
      const newSelf = oldSelf + hcSharerToSelf - hcSelfToSharer;
      const newSharer = oldSharer + hcSelfToSharer - hcSharerToSelf;
      if (newSelf > MINIMUM_HEAT_CAPACITY) this.temperature = (oldSelf * this.temperature - hcSelfToSharer * this.temperatureArchived + hcSharerToSelf * sharer.temperatureArchived) / newSelf;
      if (newSharer > MINIMUM_HEAT_CAPACITY) {
        sharer.temperature = (oldSharer * sharer.temperature - hcSharerToSelf * sharer.temperatureArchived + hcSelfToSharer * this.temperatureArchived) / newSharer;
        if (Math.abs(oldSharer) > MINIMUM_HEAT_CAPACITY && Math.abs(newSharer / oldSharer - 1) < 0.1) this.temperatureShare(sharer, OPEN_HEAT_TRANSFER_COEFFICIENT);
      }
    }
    // gases only one side had may be empty now
    const onlyOurs = ourIds.filter((id) => !theirIds.includes(id));
    const onlyTheirs = theirIds.filter((id) => !ourIds.includes(id));
    if (onlyOurs.length || onlyTheirs.length) {
      this.garbageCollect(onlyTheirs);
      sharer.garbageCollect(onlyOurs);
    }
    if (sharer.gcShare) sharer.garbageCollect();
    if (temperatureDelta > MINIMUM_TEMPERATURE_TO_MOVE || Math.abs(movedMoles) > MINIMUM_MOLES_DELTA_TO_MOVE) {
      const ours = this.totalMoles();
      const theirs = sharer.totalMoles();
      return ((this.temperatureArchived * (ours + movedMoles) - sharer.temperatureArchived * (theirs - movedMoles)) * R_IDEAL_GAS_EQUATION) / this.volume;
    }
    return 0;
  }
  /** temperature_share(): conduction with another mixture, or with a solid given its temperature and heat capacity */
  temperatureShare(sharer: GasMixture | null, conductionCoefficient: number, sharerTemperature = 0, sharerHeatCapacity = 0): number {
    if (sharer) sharerTemperature = sharer.temperatureArchived;
    const delta = this.temperatureArchived - sharerTemperature;
    if (Math.abs(delta) > MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER) {
      const selfHc = this.heatCapacity("archive");
      sharerHeatCapacity = sharerHeatCapacity || (sharer ? sharer.heatCapacity("archive") : 0);
      if (sharerHeatCapacity > MINIMUM_HEAT_CAPACITY && selfHc > MINIMUM_HEAT_CAPACITY) {
        const heat = conductionCoefficient * delta * ((selfHc * sharerHeatCapacity) / (selfHc + sharerHeatCapacity));
        this.temperature = Math.max(this.temperature - heat / selfHc, TCMB);
        sharerTemperature = Math.max(sharerTemperature + heat / sharerHeatCapacity, TCMB);
        if (sharer) sharer.temperature = sharerTemperature;
      }
    }
    return sharerTemperature;
  }
  /** compare(): the gas (or "temp") that differs enough to keep a tile active, or "" */
  compare(sample: GasMixture): string {
    const ids = new Set([...Object.keys(this.gases), ...Object.keys(sample.gases)]);
    for (const id of ids) {
      const a = this.gases[id] ?? 0;
      const b = sample.gases[id] ?? 0;
      const delta = Math.abs(a - b);
      if (delta > MINIMUM_MOLES_DELTA_TO_MOVE && delta > a * MINIMUM_AIR_RATIO_TO_MOVE) return id;
    }
    if (this.totalMoles() > MINIMUM_MOLES_DELTA_TO_MOVE && Math.abs(this.temperature - sample.temperature) > MINIMUM_TEMPERATURE_DELTA_TO_SUSPEND) return "temp";
    return "";
  }
  /** react(): every reaction keyed on a gas we have, in priority order. Returns REACTING/STOP_REACTIONS bits */
  react(holder: unknown = null): number {
    let result = NO_REACTION;
    const ids = Object.keys(this.gases);
    if (!ids.length) return result;
    const reactions: GasReaction[] = [];
    for (const id of ids) reactions.push(...(gasReactionsByKey().get(id) ?? []));
    if (!reactions.length) return result;
    reactions.sort((a, b) => b.priority - a.priority);
    this.reactionResults = {};
    const temp = this.temperature;
    const ener = this.thermalEnergy();
    for (const reaction of reactions) {
      const req = reaction.minRequirements;
      if ((req.TEMP && temp < req.TEMP) || (req.ENER && ener < req.ENER)) continue;
      let ok = true;
      for (const id in req) {
        if (id === "TEMP" || id === "ENER") continue;
        if (!(id in this.gases) || this.gases[id] < req[id]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      result |= reaction.react(this, holder);
      if (result & STOP_REACTIONS) break;
    }
    if (result) this.garbageCollect();
    return result;
  }

  /** get_breath_partial_pressure() */
  breathPartialPressure(gasPressure: number) {
    return (gasPressure * R_IDEAL_GAS_EQUATION * this.temperature) / BREATH_VOLUME;
  }
  /** Partial pressure of one gas */
  partialPressure(id: string) {
    const total = this.totalMoles();
    if (total <= 0) return 0;
    return (this.get(id) / total) * this.pressure();
  }
  /** The gas overlays to draw: each visible gas at its step, alpha i * 255 / FACTOR_GAS_VISIBLE_MAX */
  visibleGases(): { state: string; alpha: number }[] {
    const out: { state: string; alpha: number }[] = [];
    for (const k in this.gases) {
      const d = GASES[k];
      if (!d?.overlay || d.molesVisible === undefined || !(this.gases[k] > d.molesVisible)) continue;
      const step = Math.min(FACTOR_GAS_VISIBLE_MAX, Math.ceil(this.gases[k] / MOLES_GAS_VISIBLE_STEP));
      out.push({ state: d.overlay, alpha: Math.round((step * 255) / FACTOR_GAS_VISIBLE_MAX) });
    }
    return out;
  }
  /** For analyzers: pressure, each gas, temperature */
  describe(): string[] {
    const total = this.totalMoles();
    const lines = [`Pressure: ${this.pressure().toFixed(1)} kPa`];
    if (total > 0) for (const k of Object.keys(this.gases).sort()) lines.push(`${GASES[k]?.name ?? k}: ${((this.gases[k] / total) * 100).toFixed(1)} % (${this.gases[k].toFixed(2)} mol)`);
    lines.push(`Temperature: ${(this.temperature - T0C).toFixed(1)} &deg;C (${this.temperature.toFixed(1)} K)`);
    return lines;
  }
}

/** /datum/gas_mixture/turf: an empty turf has the heat capacity of space */
export class TurfGasMixture extends GasMixture {
  override heatCapacity(data: "moles" | "archive" = "moles") {
    const c = super.heatCapacity(data);
    return c || HEAT_CAPACITY_VACUUM;
  }
}

/** immutable_mixtures.dm: changes never stick */
export class ImmutableGasMixture extends GasMixture {
  initialTemperature = TCMB;
  override gcShare = true;
  constructor(volume?: number) {
    super(volume);
    this.garbageCollect();
  }
  override garbageCollect() {
    this.temperature = this.initialTemperature;
    this.temperatureArchived = this.initialTemperature;
    this.gases = {};
    this.archived = {};
  }
  override archive() {
    return true;
  }
  override merge() {
    return false;
  }
  override share(sharer: GasMixture) {
    const r = super.share(sharer, 0);
    this.garbageCollect();
    return r;
  }
  override react() {
    return NO_REACTION;
  }
  override copy(): GasMixture {
    return new (this.constructor as typeof ImmutableGasMixture)();
  }
  override copyFrom() {
    return false;
  }
  override parseGasString() {
    return false;
  }
  override temperatureShare(sharer: GasMixture | null, coeff: number, st = 0, shc = 0) {
    const r = super.temperatureShare(sharer, coeff, st, shc);
    this.temperature = this.initialTemperature;
    return r;
  }
}
/** Space: always empty and at the cosmic background temperature */
export class SpaceGasMixture extends ImmutableGasMixture {
  override heatCapacity() {
    return HEAT_CAPACITY_VACUUM;
  }
  override remove(): GasMixture {
    return this.copy();
  }
  override removeRatio(): GasMixture {
    return this.copy();
  }
}
/** Cloners: a fixed breath of nitrogen at room temperature */
export class ClonerGasMixture extends ImmutableGasMixture {
  override initialTemperature = T20C;
  override garbageCollect() {
    super.garbageCollect();
    this.gases.n2 = MOLES_O2STANDARD + MOLES_N2STANDARD;
    this.archived.n2 = 0;
  }
  override heatCapacity() {
    return (MOLES_O2STANDARD + MOLES_N2STANDARD) * 20;
  }
}

// ---- datums/atmosphere: planetary air, randomised once per round ----
interface AtmosphereDef {
  id: string;
  baseGases: Record<string, number>;
  normalGases: Record<string, number>;
  restrictedGases: Record<string, number>;
  restrictedChance: number;
  minimumPressure: number;
  maximumPressure: number;
  minimumTemp: number;
  maximumTemp: number;
}
const BODYTEMP_COLD_DAMAGE_LIMIT = 310.15 - 50;
const LAVALAND_EQUIPMENT_EFFECT_PRESSURE = 50;
const ATMOSPHERES: AtmosphereDef[] = [
  {
    id: "LAVALAND_ATMOS",
    baseGases: { o2: 5, n2: 10 },
    normalGases: { o2: 10, n2: 10, co2: 10 },
    restrictedGases: { bz: 10, miasma: 10, plasma: 0.1, water_vapor: 0.1 },
    restrictedChance: 50,
    minimumPressure: HAZARD_LOW_PRESSURE + 10,
    maximumPressure: LAVALAND_EQUIPMENT_EFFECT_PRESSURE - 1,
    minimumTemp: BODYTEMP_COLD_DAMAGE_LIMIT + 1,
    maximumTemp: 350,
  },
];
/** DM rand(L, H): an integer between the bounds */
const dmRand = (lo: number, hi: number) => Math.floor(Math.random() * (Math.floor(hi) - Math.ceil(lo) + 1)) + Math.ceil(lo);
/** /datum/atmosphere/generate_gas_string() */
function generateGasString(def: AtmosphereDef): string {
  const targetPressure = dmRand(def.minimumPressure, def.maximumPressure);
  const pressureScalar = targetPressure / def.maximumPressure;
  const gasmix = new GasMixture();
  gasmix.temperature = dmRand(def.minimumTemp, def.maximumTemp);
  for (const id in def.baseGases) gasmix.gases[id] = def.baseGases[id];
  const normal = Object.keys(def.normalGases);
  const restricted = Object.keys(def.restrictedGases);
  let gastype = "";
  while (gasmix.pressure() < targetPressure) {
    let amount: number;
    if (!(Math.random() * 100 < def.restrictedChance)) {
      gastype = normal[Math.floor(Math.random() * normal.length)];
      amount = def.normalGases[gastype];
    } else {
      gastype = restricted[Math.floor(Math.random() * restricted.length)];
      amount = def.restrictedGases[gastype];
      if (gastype in gasmix.gases) continue;
    }
    amount *= dmRand(50, 200) / 100;
    amount *= pressureScalar;
    amount = Math.ceil(amount / 0.1) * 0.1;
    gasmix.gases[gastype] = (gasmix.gases[gastype] ?? 0) + amount;
  }
  while (gasmix.pressure() > targetPressure) gasmix.gases[gastype] -= gasmix.gases[gastype] * 0.1;
  gasmix.gases[gastype] = Math.floor(gasmix.gases[gastype] / 0.1) * 0.1;
  gasmix.garbageCollect();
  const parts = Object.keys(gasmix.gases).map((id) => `${id}=${gasmix.gases[id]}`);
  parts.push(`TEMP=${gasmix.temperature}`);
  return parts.join(";");
}
/** SSair.atmos_gen */
let atmosGen: Map<string, string> | null = null;
/** SSair.preprocess_gas_string(): planetary atmosphere ids become that round's generated mix */
export function preprocessGasString(str: string): string {
  if (!atmosGen) atmosGen = new Map(ATMOSPHERES.map((d) => [d.id, generateGasString(d)]));
  return atmosGen.get(str) ?? str;
}

export function standardAir(volume = CELL_VOLUME) {
  const g = new GasMixture(volume);
  g.temperature = T20C;
  g.gases = { o2: MOLES_O2STANDARD * (volume / CELL_VOLUME), n2: MOLES_N2STANDARD * (volume / CELL_VOLUME) };
  g.archived = { o2: 0, n2: 0 };
  return g;
}

// ---- reactions.dm ----
interface GasReaction {
  id: string;
  name: string;
  priority: number;
  minRequirements: Record<string, number>;
  react(air: GasMixture, holder: unknown): number;
}
const isTurfHolder = (h: unknown) => !!h && !!gasHooks.isTurf?.(h);
/** let the floor know a fire is happening */
function fireExpose(air: GasMixture, holder: unknown) {
  if (!isTurfHolder(holder)) return;
  const temperature = air.temperature;
  if (temperature > FIRE_MINIMUM_TEMPERATURE_TO_EXIST) {
    gasHooks.hotspotExpose?.(holder, temperature, CELL_VOLUME);
    gasHooks.temperatureExpose?.(holder, air, temperature, CELL_VOLUME);
  }
}
const REACTIONS: GasReaction[] = [
  { id: "nobstop", name: "Hyper-Noblium Reaction Suppression", priority: Infinity, minRequirements: { nob: REACTION_OPPRESSION_THRESHOLD }, react: () => STOP_REACTIONS },
  {
    id: "vapor", name: "Water Vapor", priority: 1, minRequirements: { water_vapor: MOLES_GAS_VISIBLE },
    react: (air, holder) => {
      const location = isTurfHolder(holder) ? holder : null;
      if (air.temperature <= WATER_VAPOR_FREEZE) {
        if (location && gasHooks.freonAct?.(location)) return REACTING;
      } else if (location && gasHooks.waterVaporAct?.(location)) {
        air.gases.water_vapor -= MOLES_GAS_VISIBLE;
        return REACTING;
      }
      return NO_REACTION;
    },
  },
  {
    id: "nitrous_decomp", name: "Nitrous Oxide Decomposition", priority: 0, minRequirements: { TEMP: N2O_DECOMPOSITION_MIN_ENERGY, n2o: MINIMUM_MOLE_COUNT },
    react: (air) => {
      const oldHc = air.heatCapacity();
      const temperature = air.temperature;
      const burned = Math.max(0, 0.00002 * (temperature - 0.00001 * temperature ** 2)) * air.gases.n2o;
      air.gases.n2o -= burned;
      if (!burned) return NO_REACTION;
      const energy = N2O_DECOMPOSITION_ENERGY_RELEASED * burned;
      air.add("o2", burned / 2);
      air.add("n2", burned);
      const newHc = air.heatCapacity();
      if (newHc > MINIMUM_HEAT_CAPACITY) air.temperature = (temperature * oldHc + energy) / newHc;
      return REACTING;
    },
  },
  {
    id: "tritfire", name: "Tritium Combustion", priority: -1, minRequirements: { TEMP: FIRE_MINIMUM_TEMPERATURE_TO_EXIST, tritium: MINIMUM_MOLE_COUNT, o2: MINIMUM_MOLE_COUNT },
    react: (air, holder) => {
      let energy = 0;
      const oldHc = air.heatCapacity();
      const temperature = air.temperature;
      air.reactionResults.fire = 0;
      const location = isTurfHolder(holder) ? holder : null;
      let burned = 0;
      const g = air.gases;
      if (g.o2 < g.tritium || MINIMUM_TRIT_OXYBURN_ENERGY > air.thermalEnergy()) {
        burned = g.o2 / TRITIUM_BURN_OXY_FACTOR;
        g.tritium -= burned;
      } else {
        burned = g.tritium * TRITIUM_BURN_TRIT_FACTOR;
        g.tritium -= g.tritium / TRITIUM_BURN_TRIT_FACTOR;
        g.o2 -= g.tritium;
      }
      if (burned) {
        energy += FIRE_HYDROGEN_ENERGY_RELEASED * burned;
        if (location && Math.random() < 0.1 && burned > TRITIUM_MINIMUM_RADIATION_ENERGY) gasHooks.radiationPulse?.(location, energy / TRITIUM_BURN_RADIOACTIVITY_FACTOR);
        air.add("water_vapor", burned / TRITIUM_BURN_OXY_FACTOR);
        air.reactionResults.fire += burned;
      }
      if (energy > 0) {
        const newHc = air.heatCapacity();
        if (newHc > MINIMUM_HEAT_CAPACITY) air.temperature = (temperature * oldHc + energy) / newHc;
      }
      fireExpose(air, holder);
      return air.reactionResults.fire ? REACTING : NO_REACTION;
    },
  },
  {
    id: "plasmafire", name: "Plasma Combustion", priority: -2, minRequirements: { TEMP: FIRE_MINIMUM_TEMPERATURE_TO_EXIST, plasma: MINIMUM_MOLE_COUNT, o2: MINIMUM_MOLE_COUNT },
    react: (air, holder) => {
      let energy = 0;
      const oldHc = air.heatCapacity();
      const temperature = air.temperature;
      air.reactionResults.fire = 0;
      const g = air.gases;
      let plasmaBurnRate = 0;
      let oxygenBurnRate = 0;
      let temperatureScale = 0;
      let superSaturation = false;
      if (temperature > PLASMA_UPPER_TEMPERATURE) temperatureScale = 1;
      else temperatureScale = (temperature - PLASMA_MINIMUM_BURN_TEMPERATURE) / (PLASMA_UPPER_TEMPERATURE - PLASMA_MINIMUM_BURN_TEMPERATURE);
      if (temperatureScale > 0) {
        oxygenBurnRate = OXYGEN_BURN_RATE_BASE - temperatureScale;
        if (g.o2 / g.plasma > SUPER_SATURATION_THRESHOLD) superSaturation = true;
        if (g.o2 > g.plasma * PLASMA_OXYGEN_FULLBURN) plasmaBurnRate = (g.plasma * temperatureScale) / PLASMA_BURN_RATE_DELTA;
        else plasmaBurnRate = (temperatureScale * (g.o2 / PLASMA_OXYGEN_FULLBURN)) / PLASMA_BURN_RATE_DELTA;
        if (plasmaBurnRate > MINIMUM_HEAT_CAPACITY) {
          plasmaBurnRate = Math.min(plasmaBurnRate, g.plasma, g.o2 / oxygenBurnRate);
          g.plasma = QUANTIZE(g.plasma - plasmaBurnRate);
          g.o2 = QUANTIZE(g.o2 - plasmaBurnRate * oxygenBurnRate);
          air.add(superSaturation ? "tritium" : "co2", plasmaBurnRate);
          energy += FIRE_PLASMA_ENERGY_RELEASED * plasmaBurnRate;
          air.reactionResults.fire += plasmaBurnRate * (1 + oxygenBurnRate);
        }
      }
      if (energy > 0) {
        const newHc = air.heatCapacity();
        if (newHc > MINIMUM_HEAT_CAPACITY) air.temperature = (temperature * oldHc + energy) / newHc;
      }
      fireExpose(air, holder);
      return air.reactionResults.fire ? REACTING : NO_REACTION;
    },
  },
  {
    id: "fusion", name: "Plasmic Fusion", priority: 2, minRequirements: { TEMP: FUSION_TEMPERATURE_THRESHOLD, tritium: FUSION_TRITIUM_MOLES_USED, plasma: FUSION_MOLE_THRESHOLD, co2: FUSION_MOLE_THRESHOLD },
    react: (air, holder) => {
      const g = air.gases;
      const location = gasHooks.locationOf?.(holder) ?? null;
      air.analyzerResults ??= {};
      const oldHc = air.heatCapacity();
      let reactionEnergy = 0;
      const initialPlasma = g.plasma;
      const initialCarbon = g.co2;
      const scaleFactor = air.volume / Math.PI;
      const toroidalSize = 2 * Math.PI + Math.atan((air.volume - TOROID_VOLUME_BREAKEVEN) / TOROID_VOLUME_BREAKEVEN);
      let gasPower = 0;
      for (const id in g) gasPower += (GASES[id]?.fusionPower ?? 0) * g[id];
      const instability = modulus((gasPower * INSTABILITY_GAS_POWER_FACTOR) ** 2, toroidalSize);
      air.analyzerResults.fusion = instability;
      let plasma = (initialPlasma - FUSION_MOLE_THRESHOLD) / scaleFactor;
      let carbon = (initialCarbon - FUSION_MOLE_THRESHOLD) / scaleFactor;
      // a Kicked Rotator: chaotic, like particle interactions
      plasma = modulus(plasma - instability * Math.sin(carbon), toroidalSize);
      carbon = modulus(carbon - plasma, toroidalSize);
      g.plasma = plasma * scaleFactor + FUSION_MOLE_THRESHOLD;
      g.co2 = carbon * scaleFactor + FUSION_MOLE_THRESHOLD;
      const deltaPlasma = initialPlasma - g.plasma;
      reactionEnergy += deltaPlasma * PLASMA_BINDING_ENERGY;
      if (instability < FUSION_INSTABILITY_ENDOTHERMALITY) reactionEnergy = Math.max(reactionEnergy, 0);
      else if (reactionEnergy < 0) reactionEnergy *= (instability - FUSION_INSTABILITY_ENDOTHERMALITY) ** 0.5;
      if (air.thermalEnergy() + reactionEnergy < 0) {
        g.plasma = initialPlasma;
        g.co2 = initialCarbon;
        return NO_REACTION;
      }
      g.tritium -= FUSION_TRITIUM_MOLES_USED;
      if (reactionEnergy > 0) {
        air.add("o2", FUSION_TRITIUM_MOLES_USED * (reactionEnergy * FUSION_TRITIUM_CONVERSION_COEFFICIENT));
        air.add("n2o", FUSION_TRITIUM_MOLES_USED * (reactionEnergy * FUSION_TRITIUM_CONVERSION_COEFFICIENT));
      } else {
        air.add("bz", FUSION_TRITIUM_MOLES_USED * (reactionEnergy * -FUSION_TRITIUM_CONVERSION_COEFFICIENT));
        air.add("no2", FUSION_TRITIUM_MOLES_USED * (reactionEnergy * -FUSION_TRITIUM_CONVERSION_COEFFICIENT));
      }
      if (!reactionEnergy) return NO_REACTION;
      if (location) {
        const particleChance = PARTICLE_CHANCE_CONSTANT / (reactionEnergy - PARTICLE_CHANCE_CONSTANT) + 1;
        if (Math.random() * 100 < particleChance * 100) gasHooks.fireNuclearParticle?.(location);
        gasHooks.radiationPulse?.(location, Math.max(FUSION_RAD_COEFFICIENT / instability + FUSION_RAD_MAX, 0));
      }
      const newHc = air.heatCapacity();
      if (newHc > MINIMUM_HEAT_CAPACITY) air.temperature = Math.max((air.temperature * oldHc + reactionEnergy) / newHc, TCMB);
      return REACTING;
    },
  },
  {
    id: "nitrylformation", name: "Nitryl formation", priority: 3, minRequirements: { o2: 20, n2: 20, n2o: 5, TEMP: FIRE_MINIMUM_TEMPERATURE_TO_EXIST * 60 },
    react: (air) => {
      const g = air.gases;
      const temperature = air.temperature;
      const oldHc = air.heatCapacity();
      const eff = Math.min(temperature / (FIRE_MINIMUM_TEMPERATURE_TO_EXIST * 100), g.o2, g.n2);
      const energyUsed = eff * NITRYL_FORMATION_ENERGY;
      air.assertGas("no2");
      if (g.o2 - eff < 0 || g.n2 - eff < 0) return NO_REACTION;
      g.o2 -= eff;
      g.n2 -= eff;
      g.no2 += eff * 2;
      if (energyUsed > 0) {
        const newHc = air.heatCapacity();
        if (newHc > MINIMUM_HEAT_CAPACITY) air.temperature = Math.max((temperature * oldHc - energyUsed) / newHc, TCMB);
        return REACTING;
      }
      return NO_REACTION;
    },
  },
  {
    id: "bzformation", name: "BZ Gas formation", priority: 4, minRequirements: { n2o: 10, plasma: 10 },
    react: (air) => {
      const g = air.gases;
      const temperature = air.temperature;
      const pressure = air.pressure();
      const oldHc = air.heatCapacity();
      const eff = Math.min(1 / ((pressure / (0.1 * ONE_ATMOSPHERE)) * Math.max(g.plasma / g.n2o, 1)), g.n2o, g.plasma / 2);
      const energy = 2 * eff * FIRE_CARBON_ENERGY_RELEASED;
      if (g.n2o - eff < 0 || g.plasma - 2 * eff < 0 || energy <= 0) return NO_REACTION;
      air.add("bz", eff);
      if (eff === g.n2o) {
        air.gases.bz -= Math.min(pressure, 1);
        air.add("o2", Math.min(pressure, 1));
      }
      g.n2o -= eff;
      g.plasma -= 2 * eff;
      // (BZ_RESEARCH_MAX_AMOUNT is outside the original's min(), so nothing caps it)
      gasHooks.researchPoints?.(eff ** 2 * BZ_RESEARCH_SCALE);
      const newHc = air.heatCapacity();
      if (newHc > MINIMUM_HEAT_CAPACITY) air.temperature = Math.max((temperature * oldHc + energy) / newHc, TCMB);
      return REACTING;
    },
  },
  {
    id: "stimformation", name: "Stimulum formation", priority: 5, minRequirements: { tritium: 30, plasma: 10, bz: 20, no2: 30, TEMP: STIMULUM_HEAT_SCALE / 2 },
    react: (air) => {
      const g = air.gases;
      const oldHc = air.heatCapacity();
      const heatScale = Math.min(air.temperature / STIMULUM_HEAT_SCALE, g.tritium, g.plasma, g.no2);
      const change = heatScale + STIMULUM_FIRST_RISE * heatScale ** 2 - STIMULUM_FIRST_DROP * heatScale ** 3 + STIMULUM_SECOND_RISE * heatScale ** 4 - STIMULUM_ABSOLUTE_DROP * heatScale ** 5;
      air.assertGas("stim");
      if (g.tritium - heatScale < 0 || g.plasma - heatScale < 0 || g.no2 - heatScale < 0) return NO_REACTION;
      g.stim += heatScale / 10;
      g.tritium -= heatScale;
      g.plasma -= heatScale;
      g.no2 -= heatScale;
      gasHooks.researchPoints?.(STIMULUM_RESEARCH_AMOUNT * Math.max(change, 0));
      if (!change) return NO_REACTION;
      const newHc = air.heatCapacity();
      if (newHc > MINIMUM_HEAT_CAPACITY) air.temperature = Math.max((air.temperature * oldHc + change) / newHc, TCMB);
      return REACTING;
    },
  },
  {
    id: "nobformation", name: "Hyper-Noblium condensation", priority: 6, minRequirements: { n2: 10, tritium: 5, TEMP: 5000000 },
    react: (air) => {
      const g = air.gases;
      air.assertGas("nob");
      air.assertGas("bz");
      const oldHc = air.heatCapacity();
      const formed = Math.min((g.n2 + g.tritium) / 100, g.tritium / 10, g.n2 / 20);
      const energyTaken = formed * (NOBLIUM_FORMATION_ENERGY / Math.max(g.bz, 1));
      if (g.tritium - 10 * formed < 0 || g.n2 - 20 * formed < 0) return NO_REACTION;
      g.tritium -= 10 * formed;
      g.n2 -= 20 * formed;
      g.nob += formed;
      gasHooks.researchPoints?.(formed * NOBLIUM_RESEARCH_AMOUNT);
      if (formed) {
        const newHc = air.heatCapacity();
        if (newHc > MINIMUM_HEAT_CAPACITY) air.temperature = Math.max((air.temperature * oldHc - energyTaken) / newHc, TCMB);
      }
      return NO_REACTION;
    },
  },
  {
    id: "sterilization", name: "Dry Heat Sterilization", priority: -10, minRequirements: { TEMP: FIRE_MINIMUM_TEMPERATURE_TO_EXIST + 70, miasma: MINIMUM_MOLE_COUNT },
    react: (air) => {
      const g = air.gases;
      // it has to be dry
      if (g.water_vapor && g.water_vapor / air.totalMoles() > 0.1) return NO_REACTION;
      const cleaned = Math.min(g.miasma, 20 + (air.temperature - FIRE_MINIMUM_TEMPERATURE_TO_EXIST - 70) / 20);
      g.miasma -= cleaned;
      air.add("o2", cleaned);
      air.temperature += cleaned * 0.002;
      gasHooks.researchPoints?.(cleaned * MIASMA_RESEARCH_AMOUNT);
      return NO_REACTION;
    },
  },
  {
    id: "stimball", name: "Stimulum Energy Ball", priority: 7, minRequirements: { pluox: STIM_BALL_GAS_AMOUNT, stim: STIM_BALL_GAS_AMOUNT, no2: MINIMUM_MOLE_COUNT, plasma: MINIMUM_MOLE_COUNT, TEMP: FIRE_MINIMUM_TEMPERATURE_TO_EXIST },
    react: (air, holder) => {
      const g = air.gases;
      const location = gasHooks.locationOf?.(holder) ?? null;
      const oldHc = air.heatCapacity();
      for (const id of ["water_vapor", "no2", "co2", "n2"]) air.assertGas(id);
      const angle = 180 * Math.cos(((g.water_vapor / g.no2) * Math.PI) / 180) + 180;
      const stimUsed = Math.min(STIM_BALL_GAS_AMOUNT / g.plasma, g.stim);
      const pluoxUsed = Math.min(STIM_BALL_GAS_AMOUNT / g.plasma, g.pluox);
      const energy = stimUsed * STIMULUM_HEAT_SCALE;
      if (location) gasHooks.fireNuclearParticle?.(location, angle);
      g.co2 += 4 * pluoxUsed;
      g.n2 += 8 * stimUsed;
      g.pluox -= pluoxUsed;
      g.stim -= stimUsed;
      g.plasma *= 0.5;
      if (!energy) return NO_REACTION;
      const newHc = air.heatCapacity();
      if (newHc > MINIMUM_HEAT_CAPACITY) air.temperature = Math.max((air.temperature * oldHc + energy) / newHc, TCMB);
      return REACTING;
    },
  },
];
/** MODULUS(): the original's float modulus */
function modulus(x: number, y: number) {
  return x - y * Math.floor(x / y);
}
/** init_gas_reactions(): each reaction filed under its rarest required gas */
let reactionKeyCache: Map<string, GasReaction[]> | null = null;
function gasReactionsByKey(): Map<string, GasReaction[]> {
  if (reactionKeyCache) return reactionKeyCache;
  reactionKeyCache = new Map();
  for (const r of REACTIONS) {
    let key: string | null = null;
    for (const req in r.minRequirements) {
      if (!GASES[req]) continue;
      if (!key || GASES[key].rarity > GASES[req].rarity) key = req;
    }
    if (!key) continue;
    const list = reactionKeyCache.get(key) ?? [];
    list.push(r);
    reactionKeyCache.set(key, list);
  }
  return reactionKeyCache;
}
