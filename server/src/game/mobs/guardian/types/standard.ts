// Standard (guardian/types/standard.dm): a devastating punch and a battlecry to go with it
import type { Atom } from "../../../../engine/atom";
import { registerType } from "../../../../engine/registry";
import { addVerb } from "../../../verb_registry";
import { prompts } from "../../../input";
import { strippedInput } from "../../../util";
import { Living } from "../../living";
import { Guardian } from "../guardian";

/** /mob/living/simple_animal/hostile/guardian/punch */
class StandardGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/punch";
  battlecry = "AT";

  /** Battlecry(): choose what you shout as you punch people */
  async setBattlecry() {
    const input = strippedInput(await prompts.text(this, "", "What do you want your battlecry to be? Max length of 6 characters.", 7, ""), 7);
    if (input) this.battlecry = input;
  }

  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (t instanceof Living) {
      this.say(`${this.battlecry.repeat(10)}!!`);
      for (let i = 0; i < 4; i++) this.playSound(this.attackSound ?? "", 50, true, 1);
    }
    return r;
  }
}

addVerb({ name: "guardian_battlecry", label: "Set Battlecry", category: "Guardian", available: (p) => p.mob instanceof StandardGuardian, run: (p) => void (p.mob as StandardGuardian).setBattlecry() });

registerType("/mob/living/simple_animal/hostile/guardian/punch", StandardGuardian);
