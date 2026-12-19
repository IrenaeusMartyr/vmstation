// Medical exosuits: medical.dm and odysseus.dm. The Odysseus pilot's advanced medical HUD is in huds.ts.
import { registerType } from "../../engine/registry";
import { Mecha } from "./mecha";

/** /obj/mecha/medical */
export class MedicalMecha extends Mecha {
  override type = "/obj/mecha/medical";

  override mechturn(direction: number) {
    this.dir = direction;
    this.playSound("sound/mecha/mechmove01.ogg", 40, true);
    return true;
  }

  /** mechstep(): its own step sound, and no strafing */
  override mechstep(direction: number) {
    const result = this.step(direction, true);
    if (result) this.playSound("sound/mecha/mechstep.ogg", 25, true);
    return result;
  }

  override mechsteprand() {
    const result = this.step([1, 2, 4, 8, 5, 6, 9, 10][Math.floor(Math.random() * 8)], true);
    if (result) this.playSound("sound/mecha/mechstep.ogg", 25, true);
    return result;
  }
}

registerType("/obj/mecha/medical", MedicalMecha);
