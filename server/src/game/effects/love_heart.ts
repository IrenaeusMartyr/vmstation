// The love hearts (temporary_visuals/miscellaneous.dm): a heart that floats up and fades away, and one that only
// a single viewer can see.
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { game } from "../hooks";
import { rand } from "../util";
import { TempVisual } from "./effects";

const ABOVE_MOB_LAYER = 4.1;

/** /obj/effect/temp_visual/love_heart */
class LoveHeart extends TempVisual {
  override type = "/obj/effect/temp_visual/love_heart";
  override duration = 25;

  override initialize() {
    super.initialize();
    this.pixelX = rand(-10, 10);
    this.pixelY = rand(-10, 10);
    world.fx({ kind: "animate", id: this.id, offsets: [{ px: 0, py: 32, alpha: 0, ms: this.duration * 100 }] }, this);
  }
}

/** /obj/effect/temp_visual/love_heart/invisible: drawn for its seer alone */
export class InvisibleLoveHeart extends LoveHeart {
  override type = "/obj/effect/temp_visual/love_heart/invisible";
  /** The one who sees it (the "heart" onePerson alternate appearance) */
  seer: Mob | null = null;
}

const baseViewerAppearance = game.viewerAppearance.bind(game);
game.viewerAppearance = (viewer, target, ap) => {
  const out = baseViewerAppearance(viewer, target, ap);
  if (target instanceof InvisibleLoveHeart && target.seer === viewer) return { ...out, icon: "icons/effects/effects", state: "heart", layer: ABOVE_MOB_LAYER };
  return out;
};

registerType("/obj/effect/temp_visual/love_heart", LoveHeart);
registerType("/obj/effect/temp_visual/love_heart/invisible", InvisibleLoveHeart);
