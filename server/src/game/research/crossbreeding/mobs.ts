// Slimecrossing mobs (crossbreeding/_mobs.dm). The slime transformation spell is with the other shapeshifts in
// spells/wizard_spells2.ts, and the slime corgi puppy is only vars.
import { registerType } from "../../../engine/registry";
import { Slime } from "../../mobs/slime";

/** Transformed slime - Burning Black */
class TransformedSlime extends Slime {
  override type = "/mob/living/simple_animal/slime/transformedslime";

  /** Just in case. */
  override reproduce() {
    this.toChat("<span class='warning'>I can't reproduce...</span>");
  }
}

registerType("/mob/living/simple_animal/slime/transformedslime", TransformedSlime);
