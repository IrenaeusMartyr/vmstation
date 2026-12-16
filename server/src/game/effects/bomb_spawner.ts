// The bomb spawners (effects/spawners/bombspawner.dm): a transfer valve with a tank of hot plasma and one of oxygen, ready
// to go off, and the timer, proximity sensor or signaler that opens it. Cuban Pete's prize is one of these.
import { registerType } from "../../engine/registry";
import { pathOf } from "../../engine/typetree";
import { world } from "../../engine/world";
import type { Item } from "../../engine/item";
import { TransferValve } from "../atmos/bombs";
import { GASES, ONE_ATMOSPHERE, PLASMA_OXYGEN_FULLBURN, PLASMA_UPPER_TEMPERATURE, R_IDEAL_GAS_EQUATION, T0C } from "../atmos/gas";
import type { Assembly } from "../items/assembly";
import type { Tank } from "../items/tanks";
import { Effect } from "./effects";

/** /obj/effect/spawner/newbomb */
export class BombSpawner extends Effect {
  override type = "/obj/effect/spawner/newbomb";
  /** The temperatures of the tanks, in degrees Celsius */
  tempP = 1500;
  tempO = 1000;
  /** And their pressures, in kPa */
  pressureP = 10 * ONE_ATMOSPHERE;
  pressureO = 10 * ONE_ATMOSPHERE;
  assemblyType: string | { $type: string } | null = null;

  override initialize() {
    super.initialize();
    const V = world.spawn<TransferValve>("/obj/item/transfer_valve", this.loc);
    V.tankOne = this.fill(V, "/obj/item/tank/internals/plasma", "plasma", this.pressureP, this.tempP);
    V.tankTwo = this.fill(V, "/obj/item/tank/internals/oxygen", "o2", this.pressureO, this.tempO);
    const assembly = pathOf(this.assemblyType);
    if (assembly) V.attachedDevice = world.spawn<Assembly & Item>(assembly, V);
    V.updateIcon();
    this.qdel();
  }

  private fill(V: TransferValve, type: string, gas: "plasma" | "o2", pressure: number, celsius: number): Tank {
    const T = world.spawn<Tank>(type, V);
    T.air.gases[gas] = (pressure * T.volume) / (R_IDEAL_GAS_EQUATION * (celsius + T0C));
    T.air.temperature = celsius + T0C;
    return T;
  }
}

/** /obj/effect/spawner/newbomb/timer/syndicate: the plasma is as hot as makes the biggest bang */
export class SyndicateBombSpawner extends BombSpawner {
  override type = "/obj/effect/spawner/newbomb/timer/syndicate";

  override initialize() {
    this.tempP = (this.optimalBurnScale() + this.optimalBurnRatio()) / 2 - T0C;
    super.initialize();
  }

  /** OPTIMAL_TEMP_K_PLA_BURN_SCALE: mixed, the gases are just hot enough to burn at their fastest */
  private optimalBurnScale(): number {
    const plasma = this.pressureP * GASES.plasma.specificHeat;
    const oxygen = this.pressureO * GASES.o2.specificHeat;
    return plasma / ((plasma + oxygen) / PLASMA_UPPER_TEMPERATURE - oxygen / (this.tempO + T0C));
  }

  /** OPTIMAL_TEMP_K_PLA_BURN_RATIO: there is the oxygen to burn all the plasma */
  private optimalBurnRatio(): number {
    return ((this.tempO + T0C) * PLASMA_OXYGEN_FULLBURN * this.pressureP) / this.pressureO;
  }
}

registerType("/obj/effect/spawner/newbomb", BombSpawner);
registerType("/obj/effect/spawner/newbomb/timer/syndicate", SyndicateBombSpawner);
