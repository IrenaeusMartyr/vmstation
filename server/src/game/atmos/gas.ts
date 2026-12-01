// Gas mixtures. Ported from modules/atmospherics/gasmixtures. Same gases, same specific heats,
// same ideal gas law (pV = nRT)

export const R_IDEAL_GAS_EQUATION = 8.31;
export const ONE_ATMOSPHERE = 101.325;
export const TCMB = 2.7;
export const T0C = 273.15;
export const T20C = 293.15;
export const CELL_VOLUME = 2500;
export const MOLES_CELLSTANDARD = (ONE_ATMOSPHERE * CELL_VOLUME) / (T20C * R_IDEAL_GAS_EQUATION);
export const MOLES_O2STANDARD = MOLES_CELLSTANDARD * 0.21;
export const MOLES_N2STANDARD = MOLES_CELLSTANDARD * 0.79;
export const MINIMUM_MOLES_DELTA_TO_MOVE = MOLES_CELLSTANDARD * 0.001;
export const MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER = 0.5;
export const HEAT_CAPACITY_VACUUM = 7000;
export const MINIMUM_HEAT_CAPACITY = 0.0003;
export const HAZARD_HIGH_PRESSURE = 550;
export const WARNING_HIGH_PRESSURE = 325;
export const WARNING_LOW_PRESSURE = 50;
export const HAZARD_LOW_PRESSURE = 20;
export const PLASMA_MINIMUM_BURN_TEMPERATURE = 100 + T0C;
export const FIRE_MINIMUM_TEMPERATURE_TO_EXIST = 100 + T0C;
export const FIRE_PLASMA_ENERGY_RELEASED = 3000000;
export const PLASMA_UPPER_TEMPERATURE = 1370 + T0C;
export const PLASMA_OXYGEN_FULLBURN = 10;
export const OXYGEN_BURN_RATE_BASE = 1.4;
export const PLASMA_BURN_RATE_DELTA = 9;
export const MOLES_GAS_VISIBLE = 0.25;

export interface GasDef {
  id: string;
  name: string;
  specificHeat: number;
  overlay?: string;
  molesVisible?: number;
}

export const GASES: Record<string, GasDef> = {
  o2: { id: "o2", name: "Oxygen", specificHeat: 20 },
  n2: { id: "n2", name: "Nitrogen", specificHeat: 20 },
  co2: { id: "co2", name: "Carbon Dioxide", specificHeat: 30 },
  plasma: { id: "plasma", name: "Plasma", specificHeat: 200, overlay: "plasma", molesVisible: MOLES_GAS_VISIBLE },
  water_vapor: { id: "water_vapor", name: "Water Vapor", specificHeat: 40, overlay: "water_vapor", molesVisible: MOLES_GAS_VISIBLE },
  nob: { id: "nob", name: "Hyper-noblium", specificHeat: 2000, overlay: "freon", molesVisible: MOLES_GAS_VISIBLE },
  n2o: { id: "n2o", name: "Nitrous Oxide", specificHeat: 40, overlay: "nitrous_oxide", molesVisible: MOLES_GAS_VISIBLE * 2 },
  no2: { id: "no2", name: "Nitryl", specificHeat: 20, overlay: "nitryl", molesVisible: MOLES_GAS_VISIBLE },
  tritium: { id: "tritium", name: "Tritium", specificHeat: 10, overlay: "tritium", molesVisible: MOLES_GAS_VISIBLE },
  bz: { id: "bz", name: "BZ", specificHeat: 20 },
  stim: { id: "stim", name: "Stimulum", specificHeat: 5 },
  pluox: { id: "pluox", name: "Pluoxium", specificHeat: 80 },
  miasma: { id: "miasma", name: "Miasma", specificHeat: 20, overlay: "miasma", molesVisible: MOLES_GAS_VISIBLE * 60 },
};

export class GasMixture {
  gases: Record<string, number> = {};
  temperature = T20C;
  volume = CELL_VOLUME;

  constructor(volume = CELL_VOLUME) {
    this.volume = volume;
  }

  /** Parses the original initial_gas_mix strings like "o2=22;n2=82;TEMP=293.15" */
  static parse(str: string, volume = CELL_VOLUME): GasMixture {
    const g = new GasMixture(volume);
    for (const part of str.split(";")) {
      const [k, v] = part.split("=");
      if (!k || v === undefined) continue;
      if (k === "TEMP") g.temperature = Number(v);
      else g.gases[k] = Number(v);
    }
    return g;
  }

  get(id: string) {
    return this.gases[id] ?? 0;
  }
  set(id: string, moles: number) {
    if (moles <= 0.0001) delete this.gases[id];
    else this.gases[id] = moles;
  }
  add(id: string, moles: number) {
    this.set(id, this.get(id) + moles);
  }

  totalMoles() {
    let t = 0;
    for (const k in this.gases) t += this.gases[k];
    return t;
  }

  heatCapacity() {
    let c = 0;
    for (const k in this.gases) c += this.gases[k] * (GASES[k]?.specificHeat ?? 20);
    return c;
  }

  pressure() {
    if (this.volume <= 0) return 0;
    return (this.totalMoles() * R_IDEAL_GAS_EQUATION * this.temperature) / this.volume;
  }

  thermalEnergy() {
    return this.temperature * this.heatCapacity();
  }

  copy(): GasMixture {
    const g = new GasMixture(this.volume);
    g.gases = { ...this.gases };
    g.temperature = this.temperature;
    return g;
  }

  /** Take `amount` moles out (proportionally) and return them as a new mixture */
  remove(amount: number): GasMixture {
    const total = this.totalMoles();
    const out = new GasMixture(this.volume);
    out.temperature = this.temperature;
    if (total <= 0 || amount <= 0) return out;
    const ratio = Math.min(1, amount / total);
    for (const k in this.gases) {
      const m = this.gases[k] * ratio;
      out.gases[k] = m;
      this.set(k, this.gases[k] - m);
    }
    return out;
  }

  removeRatio(ratio: number) {
    return this.remove(this.totalMoles() * ratio);
  }

  /** Pour another mixture into this one, mixing temperatures by heat capacity */
  merge(other: GasMixture) {
    const c1 = this.heatCapacity();
    const c2 = other.heatCapacity();
    if (c1 + c2 > 0) this.temperature = (this.temperature * c1 + other.temperature * c2) / (c1 + c2);
    for (const k in other.gases) this.add(k, other.gases[k]);
  }

  /**
   * share gas with a neighbour. Moves `ratio` of the difference of every gas, and the moving gas
   * carries its heat with it. Returns how many moles moved (for deciding if we can go to sleep)
   */
  share(other: GasMixture, ratio = 0.25): number {
    let moved = 0;
    let e1 = this.thermalEnergy();
    let e2 = other.thermalEnergy();
    const keys = new Set([...Object.keys(this.gases), ...Object.keys(other.gases)]);
    for (const k of keys) {
      const d = (this.get(k) - other.get(k)) * ratio;
      if (Math.abs(d) < 0.0001) continue;
      const sh = GASES[k]?.specificHeat ?? 20;
      const t = d > 0 ? this.temperature : other.temperature;
      e1 -= d * sh * t;
      e2 += d * sh * t;
      this.set(k, this.get(k) - d);
      other.set(k, other.get(k) + d);
      moved += Math.abs(d);
    }
    const c1 = this.heatCapacity();
    const c2 = other.heatCapacity();
    if (c1 > 0.0001) this.temperature = Math.max(TCMB, e1 / c1);
    if (c2 > 0.0001) other.temperature = Math.max(TCMB, e2 / c2);
    // A little conduction too so temperatures even out
    this.conduct(other, 0.1);
    return moved;
  }

  /** Dump into the void of space. The original treated space as an infinite vacuum, so do we */
  shareWithSpace(ratio = 0.25) {
    let moved = 0;
    for (const k of Object.keys(this.gases)) {
      const d = this.gases[k] * ratio;
      moved += d;
      this.set(k, this.gases[k] - d);
    }
    this.temperatureShareVacuum(ratio * 0.4);
    return moved;
  }

  temperatureShareVacuum(coeff: number) {
    const c = this.heatCapacity();
    if (c <= 0) {
      this.temperature = TCMB;
      return;
    }
    const delta = (this.temperature - TCMB) * coeff * (HEAT_CAPACITY_VACUUM / (c + HEAT_CAPACITY_VACUUM));
    this.temperature = Math.max(TCMB, this.temperature - delta);
  }

  conduct(other: GasMixture, coeff: number) {
    const dt = this.temperature - other.temperature;
    if (Math.abs(dt) < MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER) return;
    const c1 = this.heatCapacity();
    const c2 = other.heatCapacity();
    if (c1 <= 0 || c2 <= 0) return;
    const heat = (coeff * dt * (c1 * c2)) / (c1 + c2);
    this.temperature -= heat / c1;
    other.temperature += heat / c2;
  }

  /** temperature_share() with a solid (a floor, a wall): returns the solid's new temperature */
  temperatureShareSolid(coeff: number, solidTemp: number, solidHeatCapacity: number): number {
    const dt = this.temperature - solidTemp;
    if (Math.abs(dt) <= MINIMUM_TEMPERATURE_DELTA_TO_CONSIDER) return solidTemp;
    const c = this.heatCapacity();
    if (solidHeatCapacity <= MINIMUM_HEAT_CAPACITY || c <= MINIMUM_HEAT_CAPACITY) return solidTemp;
    const heat = (coeff * dt * (c * solidHeatCapacity)) / (c + solidHeatCapacity);
    this.temperature = Math.max(this.temperature - heat / c, TCMB);
    return Math.max(solidTemp + heat / solidHeatCapacity, TCMB);
  }

  /** Partial pressure of one gas */
  partialPressure(id: string) {
    const total = this.totalMoles();
    if (total <= 0) return 0;
    return (this.get(id) / total) * this.pressure();
  }

  /**
   * reactions. Right now: plasma fire (and the tritium/water byproducts), same numbers as the original
   * plasmafire reaction. Returns true if something burned
   */
  react(): boolean {
    const plasma = this.get("plasma");
    const o2 = this.get("o2");
    if (this.temperature < PLASMA_MINIMUM_BURN_TEMPERATURE || plasma < 0.5 || o2 < 0.5) return false;
    const oldHeat = this.heatCapacity();
    let tempScale = 0;
    if (this.temperature > PLASMA_UPPER_TEMPERATURE) tempScale = 1;
    else tempScale = (this.temperature - PLASMA_MINIMUM_BURN_TEMPERATURE) / (PLASMA_UPPER_TEMPERATURE - PLASMA_MINIMUM_BURN_TEMPERATURE);
    if (tempScale <= 0) return false;
    const oxygenBurnRate = OXYGEN_BURN_RATE_BASE - tempScale;
    let plasmaBurnRate: number;
    if (o2 > plasma * PLASMA_OXYGEN_FULLBURN) plasmaBurnRate = (plasma * tempScale) / PLASMA_BURN_RATE_DELTA;
    else plasmaBurnRate = (tempScale * (o2 / PLASMA_OXYGEN_FULLBURN)) / PLASMA_BURN_RATE_DELTA;
    if (plasmaBurnRate <= 0.0001) return false;
    plasmaBurnRate = Math.min(plasmaBurnRate, plasma, o2 / oxygenBurnRate);
    this.set("plasma", plasma - plasmaBurnRate);
    this.set("o2", o2 - plasmaBurnRate * oxygenBurnRate);
    // Super saturated o2 makes tritium in the original. Kept it
    if (o2 / Math.max(plasma, 0.0001) > 96) this.add("tritium", plasmaBurnRate);
    else this.add("co2", plasmaBurnRate);
    const energy = FIRE_PLASMA_ENERGY_RELEASED * plasmaBurnRate;
    const newHeat = this.heatCapacity();
    if (newHeat > 0.0001) this.temperature = (this.temperature * oldHeat + energy) / newHeat;
    return true;
  }

  /** gases you can see (plasma is purple etc) */
  visibleGases(): string[] {
    const out: string[] = [];
    for (const k in this.gases) {
      const d = GASES[k];
      if (d?.overlay && d.molesVisible !== undefined && this.gases[k] > d.molesVisible) out.push(d.overlay);
    }
    return out;
  }

  /** for analyzers: "Oxygen: 21 %" lines */
  describe(): string[] {
    const total = this.totalMoles();
    const lines = [`Pressure: ${this.pressure().toFixed(1)} kPa`];
    if (total > 0) for (const k of Object.keys(this.gases).sort()) lines.push(`${GASES[k]?.name ?? k}: ${((this.gases[k] / total) * 100).toFixed(1)} % (${this.gases[k].toFixed(2)} mol)`);
    lines.push(`Temperature: ${(this.temperature - T0C).toFixed(1)} &deg;C (${this.temperature.toFixed(1)} K)`);
    return lines;
  }
}

export function standardAir(volume = CELL_VOLUME) {
  const g = new GasMixture(volume);
  g.gases = { o2: MOLES_O2STANDARD * (volume / CELL_VOLUME), n2: MOLES_N2STANDARD * (volume / CELL_VOLUME) };
  return g;
}

/** Original gas datum path -> our gas id */
export const GAS_PATHS: Record<string, string> = {
  "/datum/gas/oxygen": "o2", "/datum/gas/nitrogen": "n2", "/datum/gas/carbon_dioxide": "co2", "/datum/gas/plasma": "plasma",
  "/datum/gas/nitrous_oxide": "n2o", "/datum/gas/water_vapor": "water_vapor", "/datum/gas/bz": "bz", "/datum/gas/tritium": "tritium",
  "/datum/gas/hypernoblium": "nob", "/datum/gas/nitryl": "no2", "/datum/gas/stimulum": "stim", "/datum/gas/pluoxium": "pluox", "/datum/gas/miasma": "miasma",
};
