// Chaos (guardian/types/fire.dm): sets alight whoever it bumps, and makes its victims see everyone as itself
import type { Atom } from "../../../../engine/atom";
import type { Movable } from "../../../../engine/movable";
import { registerType } from "../../../../engine/registry";
import { halDelusion } from "../../../hallucination";
import { Living } from "../../living";
import { Human } from "../../human";
import { Guardian } from "../guardian";

/** /mob/living/simple_animal/hostile/guardian/fire */
class ChaosGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/fire";

  override life(seconds: number) {
    super.life(seconds);
    if (this.summoner) {
      this.summoner.extinguish();
      this.summoner.adjustFireStacks(-20);
    }
  }

  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (r && t instanceof Human && t !== this.summoner) void halDelusion(t, "custom", 20000, false, { icon: this.icon, state: this.iconState, name: "" });
    return r;
  }

  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    this.collisionIgnite(AM);
  }

  override bumpedBy(AM: Movable) {
    super.bumpedBy(AM);
    this.collisionIgnite(AM);
  }

  override bump(AM: Atom): boolean {
    const r = super.bump(AM);
    this.collisionIgnite(AM);
    return r;
  }

  private collisionIgnite(AM: Atom) {
    if (!(AM instanceof Living)) return;
    if (!this.hasmatchingsummoner(AM) && AM !== this.summoner && AM.fireStacks < 7) {
      AM.fireStacks = 7;
      AM.igniteMob();
    }
  }
}

registerType("/mob/living/simple_animal/hostile/guardian/fire", ChaosGuardian);
