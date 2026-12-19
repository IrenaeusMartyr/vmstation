// /datum/action/small_sprite (datums/action.dm): a giant mob sees itself as its small sprite, while everyone else
// still sees it giant. The owner gets an alternate appearance only it sees, overlays and all
import { registerType } from "../engine/registry";
import { Action } from "./action";
import { addImage, removeImage, type ViewerImage } from "./hallucination";

/** /datum/action/small_sprite: Toggle Giant Sprite */
export class SmallSpriteAction extends Action {
  override name = "Toggle Giant Sprite";
  override desc: string | null = "Others will always see you as giant";
  override iconIcon = "icons/mob/actions/actions_xeno";
  override buttonIconState = "smallqueen";
  override backgroundIconState = "bg_alien";
  small = false;
  smallIcon: string | null = null;
  smallIconState: string | null = null;
  /** The "smallsprite" alternate appearance, while it's shown */
  private image: ViewerImage | null = null;

  override trigger(): boolean {
    super.trigger();
    const owner = this.owner;
    if (!owner) return false;
    if (!this.small) {
      // Drawn on the owner's tile, its pixel offsets undone
      this.image = addImage(owner, { on: owner, override: { icon: this.smallIcon ?? "", state: this.smallIconState ?? "", px: 0, py: 0 }, keepOverlays: true });
      this.small = true;
    } else {
      removeImage(owner, this.image);
      this.image = null;
      this.small = false;
    }
    return true;
  }

  override remove(M: Parameters<Action["remove"]>[0]) {
    if (M && this.image) removeImage(M, this.image);
    this.image = null;
    this.small = false;
    super.remove(M);
  }
}

registerType("/datum/action/small_sprite", SmallSpriteAction);
