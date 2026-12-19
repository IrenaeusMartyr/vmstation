// datums/physiology.dm: modifiers a human keeps whatever species it becomes

/** /datum/physiology */
export class Physiology {
  /** % of brute damage taken from all sources */
  bruteMod = 1;
  /** % of burn damage taken from all sources */
  burnMod = 1;
  /** % of toxin damage taken from all sources */
  toxMod = 1;
  /** % of oxygen damage taken from all sources */
  oxyMod = 1;
  /** % of clone damage taken from all sources */
  cloneMod = 1;
  /** % of stamina damage taken from all sources */
  staminaMod = 1;
  /** % of brain damage taken from all sources */
  brainMod = 1;
  /** % of brute damage taken from low or high pressure (stacks with brute_mod) */
  pressureMod = 1;
  /** % of burn damage taken from heat (stacks with burn_mod) */
  heatMod = 1;
  /** % of burn damage taken from cold (stacks with burn_mod) */
  coldMod = 1;
  /** % damage reduction from all sources */
  damageResistance = 0;
  /** resistance to shocks */
  siemensCoeff = 1;
  /** % stun modifier */
  stunMod = 1;
  /** % bleeding modifier */
  bleedMod = 1;
  /** % of hunger rate taken per tick */
  hungerMod = 1;
  /** Speed mod for do_after. Lower is better */
  doAfterSpeed = 1;
}
