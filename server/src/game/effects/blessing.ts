// Holy water blessings. Ported from game/objects/effects/blessing.dm and the blessedAware alternate appearance of
// game/alternate_appearance.dm.
//
// Holy water splashed on a floor blesses it, once per tile: cult teleports into it are refused (effects/teleport.ts),
// and chaplains, wraiths, revenants, the Eminence and wizards see a faint glow on it.
import { hasTrade } from "../mind";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { game } from "../hooks";
import { Effect } from "./effects";
import { isWizard } from "../antag/wizard";

/** ABOVE_OPEN_TURF_LAYER */
const ABOVE_OPEN_TURF_LAYER = 2.04;

/** /datum/atom_hud/alternate_appearance/basic/blessedAware: mobShouldSee() */
function blessedAware(M: Mob): boolean {
  if (hasTrade(M, "Chaplain")) return true;
  if (M.isType("/mob/living/simple_animal/hostile/construct/wraith")) return true;
  return M.isType("/mob/living/simple_animal/revenant") || M.isType("/mob/camera/eminence") || isWizard(M);
}

/** /obj/effect/blessing */
export class Blessing extends Effect {
  override type = "/obj/effect/blessing";
  override initialize() {
    super.initialize();
    // One to a tile
    const T = this.loc as Turf | null;
    if (T?.contents.some((B) => B !== this && B instanceof Blessing)) queueMicrotask(() => this.qdel());
  }
}

// The blessed glow, drawn for those aware of blessings
const previousViewerAppearance = game.viewerAppearance.bind(game);
game.viewerAppearance = (viewer, target, ap) => {
  const out = previousViewerAppearance(viewer, target, ap);
  if (!(target instanceof Blessing) || !blessedAware(viewer)) return out;
  return { ...out, overlays: [...(out.overlays ?? []), { icon: "icons/effects/effects", state: "blessed", layer: ABOVE_OPEN_TURF_LAYER, alpha: 64 }] };
};

registerType("/obj/effect/blessing", Blessing);
