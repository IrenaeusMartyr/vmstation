// The rot component, from datums/components/rot.dm: rotting things put miasma into the air around them every second,
// unless the room is already near its pressure warning. Corpses rot once they've been dead two minutes, unless
// they're coffined, bagged or in a morgue tray, embalmed with formaldehyde, husked, chilled, or neither organic
// nor undead. Gibs rot from two minutes after they land
import { Trait } from "../../engine/traits";
import type { Atom } from "../../engine/atom";
import { SSprocessing } from "../../controllers/subsystems";
import { GasMixture, WARNING_HIGH_PRESSURE, T0C } from "../atmos/gas";
import { airUpdateTurf, assumeAir, returnAir } from "../atmos/air";
import { Stat } from "../../engine/mob";
import type { Carbon } from "../mobs/human";
import { world } from "../../engine/world";

/** MIASMA_CORPSE_MOLES and MIASMA_GIBS_MOLES */
export const MIASMA_CORPSE_MOLES = 0.02;
export const MIASMA_GIBS_MOLES = 0.005;
/** BODYTEMP_NORMAL */
const BODYTEMP_NORMAL = 310.15;

const rotting = new WeakMap<Atom, Rot>();

/** /datum/component/rot */
export class Rot {
  destroyed = false;
  constructor(
    readonly parent: Atom,
    readonly amount: number,
  ) {
    SSprocessing.processing.add(this);
  }
  process() {
    const T = this.parent.getTurf();
    if (!T || !T.isType("/turf/open") || returnAir(T).pressure() > WARNING_HIGH_PRESSURE - 10) return;
    const stank = new GasMixture();
    stank.set("miasma", this.amount);
    // Otherwise the gas is below 2.7K
    stank.temperature = BODYTEMP_NORMAL;
    assumeAir(T, stank);
    airUpdateTurf(T);
  }
  qdel() {
    this.destroyed = true;
    SSprocessing.processing.delete(this);
    if (rotting.get(this.parent) === this) rotting.delete(this.parent);
  }
}

/** /datum/component/rot/corpse */
export class CorpseRot extends Rot {
  constructor(readonly corpse: Carbon) {
    super(corpse, MIASMA_CORPSE_MOLES);
  }
  override process() {
    const C = this.corpse;
    if (C.destroyed || C.stat !== Stat.Dead) {
      this.qdel();
      return;
    }
    // Wait a bit before decaying
    if (world.time - C.timeOfDeath < 2 * 60_000) return;
    // Properly stored corpses shouldn't create miasma
    const L = C.loc;
    if (L && (L.isType("/obj/structure/closet/crate/coffin") || L.isType("/obj/structure/closet/body_bag") || L.isType("/obj/structure/bodycontainer"))) return;
    // No decay if formaldehyde in corpse or when the corpse is charred
    if (C.reagents.has("/datum/reagent/toxin/formaldehyde", 15) || C.hasTrait(Trait.Husk)) return;
    // Also no decay if corpse chilled or not organic/undead
    if (C.bodytemperature <= T0C - 10 || (!C.mobBiotypes.includes("organic") && !C.mobBiotypes.includes("undead"))) return;
    super.process();
  }
}

/** AddComponent(/datum/component/rot/gibs) */
export function addRot(A: Atom, amount: number) {
  rotting.get(A)?.qdel();
  rotting.set(A, new Rot(A, amount));
}

/** LoadComponent(/datum/component/rot/corpse): once per corpse */
export function loadCorpseRot(C: Carbon) {
  if (rotting.has(C)) return;
  rotting.set(C, new CorpseRot(C));
}
