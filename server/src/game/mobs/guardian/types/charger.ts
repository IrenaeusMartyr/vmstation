// Charger (guardian/types/charger.dm): very fast, and charges at things, slamming into whoever it meets
import { escapeHtml as e, type Atom } from "../../../../engine/atom";
import type { ThrownThing } from "../../../../engine/movable";
import { registerType } from "../../../../engine/registry";
import { world } from "../../../../engine/world";
import type { Decoy } from "../../../effects/effects";
import { Living } from "../../living";
import { Human } from "../../human";
import { Guardian } from "../guardian";

/** /mob/living/simple_animal/hostile/guardian/charger */
class ChargerGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/charger";
  charging = false;
  private chargealert = false;

  override life(seconds: number) {
    super.life(seconds);
    if (this.rangedCooldown <= world.time) {
      if (!this.chargealert) this.chargealert = !!this.throwAlert("charge", "/obj/screen/alert/cancharge");
    } else {
      this.clearAlert("charge");
      this.chargealert = false;
    }
  }

  override openFire(A: Atom) {
    if (this.charging) return;
    this.visibleMessage(`<span class='danger'><b>${e(this.name)}</b> ${e(this.rangedMessage)} at ${e(A.name)}!</span>`);
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    this.clearAlert("charge");
    this.chargealert = false;
    this.shoot(A);
  }

  override shoot(targetedAtom: Atom) {
    this.charging = true;
    this.throwAt(targetedAtom, this.range, 1, this, false, true, () => (this.charging = false));
    return undefined;
  }

  /** Move(): a fading copy left behind each step of the charge */
  override step(dir: number, ignoreAnchored = false): boolean {
    if (this.charging) world.spawn<Decoy>("/obj/effect/temp_visual/decoy/fading", this.loc).mimic(this);
    return super.step(dir, ignoreAnchored);
  }

  override snapback() {
    if (!this.charging) super.snapback();
  }

  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    if (!this.charging) return super.throwImpact(hitAtom, TT);
    if (hitAtom instanceof Living && hitAtom !== this.summoner) {
      const L = hitAtom;
      let blocked = false;
      if (this.hasmatchingsummoner(hitAtom)) blocked = true; // if the summoner matches don't hurt them
      if (hitAtom instanceof Human && hitAtom.checkShields(this, 90, this.name, "thrown")) blocked = true;
      if (!blocked) {
        L.dropAllHeld();
        L.visibleMessage(`<span class='danger'>${e(this.name)} slams into ${e(L.name)}!</span>`, `<span class='userdanger'>${e(this.name)} slams into you!</span>`);
        L.applyDamage(20, "brute");
        L.getTurf()?.playSound("sound/effects/meteorimpact.ogg", 100, true);
        L.client?.sendFx({ kind: "shake", duration: 400, strength: 3 }); // shake_camera(L, 4, 3)
        this.client?.sendFx({ kind: "shake", duration: 200, strength: 3 }); // shake_camera(src, 2, 3)
      }
    }
    this.charging = false;
    return false;
  }
}

registerType("/mob/living/simple_animal/hostile/guardian/charger", ChargerGuardian);
