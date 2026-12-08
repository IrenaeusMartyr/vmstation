// Hyperspace ripples (modules/shuttle/ripple.dm): the outline of an arriving shuttle, fading in on the spot it will
// land in the last ten seconds of its flight
import { registerType } from "../../engine/registry";
import { AbstractEffect } from "../effects/effects";

/** RIPPLE_LAYER */
const RIPPLE_LAYER = 5.1;
/** How often the fade-in steps its alpha up (the original tweens it on the client) */
const FADE_STEP = 5;

export class Ripple extends AbstractEffect {
  override type = "/obj/effect/abstract/ripple";

  override initialize() {
    super.initialize();
    this.name = "hyperspace ripple";
    this.desc = "Something is coming through hyperspace, you can see the visual disturbances. It's probably best not to be on top of these when whatever is tunneling comes through.";
    this.icon = "icons/effects/effects";
    this.iconState = "medi_holo";
    this.anchored = true;
    this.density = false;
    this.layer = RIPPLE_LAYER;
    this.mouseOpacity = 1;
    this.alpha = 0;
  }

  /** animate(alpha = 255, time = timeLeft), then the icon's own animation stopped after 8 deciseconds */
  startFade(timeLeft: number) {
    if (timeLeft <= 0) this.alpha = 255;
    for (let t = FADE_STEP; t < timeLeft + FADE_STEP; t += FADE_STEP) {
      const alpha = Math.min(255, Math.round((255 * t) / timeLeft));
      this.addTimer(() => {
        this.alpha = alpha;
      }, t);
    }
    this.addTimer(() => {
      this.iconState = "medi_holo_no_anim";
    }, 8);
  }
}

registerType("/obj/effect/abstract/ripple", Ripple);
