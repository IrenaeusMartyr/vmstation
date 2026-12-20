// Protector (guardian/types/protector.dm): leashes its summoner to itself, and has a near-invulnerable protection mode
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../../../engine/atom";
import { registerType } from "../../../../engine/registry";
import { world } from "../../../../engine/world";
import { pTheir } from "../../../util";
import { Guardian, getDist, initialOf } from "../guardian";

/** MOB_LAYER */
const MOB_LAYER = 4;

/** /mob/living/simple_animal/hostile/guardian/protector */
class ProtectorGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/protector";
  toggle = false;

  override exAct(severity: number) {
    if (severity === 1) this.adjustBruteLoss(400); // if in protector mode, will do 20 damage and not actually necessarily kill the summoner
    else super.exAct(severity);
    if (this.toggle) this.visibleMessage(`<span class='danger'>The explosion glances off ${e(this.name)}'s energy shielding!</span>`);
  }

  override adjustHealth(amount: number, update = true, forced = false): number {
    const r = super.adjustHealth(amount, update, forced);
    if (r > 0 && this.toggle) world.fx({ kind: "flick", id: this.id, icon: "icons/effects/effects", state: "shield-flash", duration: 500, overlay: true, color: this.nameDatum.colour }, this);
    return r;
  }

  override toggleMode() {
    if (this.cooldown > world.time) return;
    this.cooldown = world.time + 1000;
    if (this.toggle) {
      this.meleeDamageLower = initialOf<number>(this, "meleeDamageLower");
      this.meleeDamageUpper = initialOf<number>(this, "meleeDamageUpper");
      this.speed = initialOf<number>(this, "speed");
      this.damageCoeff = { brute: 0.4, fire: 0.4, tox: 0.4, clone: 0.4, stamina: 0, oxy: 0.4 };
      this.toChat("<span class='danger'><B>You switch to combat mode.</span></B>");
      this.toggle = false;
    } else {
      this.meleeDamageLower = 2;
      this.meleeDamageUpper = 2;
      this.speed = 100;
      this.damageCoeff = { brute: 0.05, fire: 0.05, tox: 0.05, clone: 0.05, stamina: 0, oxy: 0.05 }; // damage? what's damage?
      this.toChat("<span class='danger'><B>You switch to protection mode.</span></B>");
      this.toggle = true;
    }
    this.updateIcon();
  }

  /** The shield overlay of protection mode */
  override buildOverlays(): Overlay[] {
    if (!this.toggle) return super.buildOverlays();
    return [...super.buildOverlays(), { icon: "icons/effects/effects", state: "shield-grey", layer: MOB_LAYER + 0.01, color: this.nameDatum.colour }];
  }

  /** snapback(): snap to what? snap to the guardian! */
  override snapback() {
    const S = this.summoner;
    if (!S || getDist(S.getTurf(), this.getTurf()) <= this.range) return;
    if (S.loc?.isType("/obj/effect")) {
      this.toChat(`<span class='holoparasite'>You moved out of range, and were pulled back! You can only move ${this.range} meters from ${e(S.realName)}!</span>`);
      this.visibleMessage(`<span class='danger'>${e(this.name)} jumps back to its user.</span>`);
      this.recall(true);
    } else {
      S.toChat(`<span class='holoparasite'>You moved out of range, and were pulled back! You can only move ${this.range} meters from <font color="${this.nameDatum.colour}"><b>${e(this.realName)}</b></font>!</span>`);
      S.visibleMessage(`<span class='danger'>${e(S.name)} jumps back to ${pTheir(S)} protector.</span>`);
      world.spawn("/obj/effect/temp_visual/guardian/phase/out", S.getTurf());
      S.forceMove(this.getTurf());
      world.spawn("/obj/effect/temp_visual/guardian/phase", S.getTurf());
    }
  }
}

registerType("/mob/living/simple_animal/hostile/guardian/protector", ProtectorGuardian);
