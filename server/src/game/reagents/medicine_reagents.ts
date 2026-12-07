// /datum/reagent/medicine (modules/reagents/chemistry/reagents/medicine_reagents.dm): medicines stay in the body
// longer the better the patient's metabolism.
import { Reagent, registerReagent, type ReagentMob } from "./reagent";

export class MedicineReagent extends Reagent {
  override type = "/datum/reagent/medicine";
  override name = "Medicine";
  override tasteDescription = "bitterness";

  override onMobLife(M: ReagentMob): void {
    this.currentCycle++;
    this.holder?.remove(this.type, this.metabolizationRate / (M.metabolismEfficiency ?? 1));
  }
}

registerReagent(MedicineReagent);
