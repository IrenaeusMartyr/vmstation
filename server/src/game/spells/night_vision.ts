// Toggle Night Vision. Ported from the /obj/effect/proc_holder/spell/targeted/night_vision definition in
// mob/living/simple_animal/hostile/statue.dm: each cast steps the caster's lighting plane through
// visible, more, full and off, and renames the spell to match
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Living } from "../mobs/living";
import { LIGHTING_PLANE_ALPHA_VISIBLE, LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE, LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE, LIGHTING_PLANE_ALPHA_INVISIBLE } from "../medical/internal_organs/eyes";
import { type Spell, TargetedSpell, registerSpell } from "./spell";

const SPELL = "/obj/effect/proc_holder/spell";

export class NightVision extends TargetedSpell {
  override type = `${SPELL}/targeted/night_vision`;
  override name = "Toggle Nightvision [ON]";
  override desc = "Toggle your nightvision mode.";
  override chargeMax = 1000;
  override clothesReq = false;
  override message = "<span class='notice'>You toggle your night vision!</span>";
  override range = -1;
  override includeUser = true;
  override cast(targets: Atom[], _user: Mob | null) {
    for (const target of targets) {
      if (!(target instanceof Living)) continue;
      switch (target.lightingAlpha) {
        case LIGHTING_PLANE_ALPHA_VISIBLE:
          target.lightingAlpha = LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE;
          this.name = "Toggle Nightvision [More]";
          break;
        case LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE:
          target.lightingAlpha = LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE;
          this.name = "Toggle Nightvision [Full]";
          break;
        case LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE:
          target.lightingAlpha = LIGHTING_PLANE_ALPHA_INVISIBLE;
          this.name = "Toggle Nightvision [OFF]";
          break;
        default:
          target.lightingAlpha = LIGHTING_PLANE_ALPHA_VISIBLE;
          this.name = "Toggle Nightvision [ON]";
      }
      target.updateSight();
    }
  }
}

/** The revenant's and the regal rat's version: free to toggle, on the revenant's action background */
export class NightVisionRevenant extends NightVision {
  override type = `${SPELL}/targeted/night_vision/revenant`;
  override chargeMax = 0;
  override panel = "Revenant Abilities";
  override message = "<span class='revennotice'>You toggle your night vision.</span>";
  override actionIcon = "icons/mob/actions/actions_revenant";
  override actionIconState = "r_nightvision";
  override actionBackgroundIconState = "bg_revenant";
}

for (const C of [NightVision, NightVisionRevenant]) registerSpell(new C().type, C as unknown as new () => Spell);
