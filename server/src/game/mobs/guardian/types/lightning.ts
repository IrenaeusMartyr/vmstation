// Lightning (guardian/types/lightning.dm): lightning chains to its summoner and its victims that shock everything
// near them
import type { Atom } from "../../../../engine/atom";
import { escapeHtml as e } from "../../../../engine/atom";
import { Stat } from "../../../../engine/mob";
import type { Turf } from "../../../../engine/turf";
import { registerType } from "../../../../engine/registry";
import { world } from "../../../../engine/world";
import { beam, type Beam } from "../../../effects/beam";
import { pick, rand } from "../../../util";
import { Living } from "../../living";
import { Carbon, Human } from "../../human";
import { Guardian } from "../guardian";

/** get_turf_pixel(): the turf a beam segment's middle is drawn over */
function turfPixel(A: Atom): Turf | null {
  const T = A.getTurf();
  if (!T) return null;
  return world.turfAt(T.x + Math.floor(((A.pixelX ?? 0) + 16) / 32), T.y + Math.floor(((A.pixelY ?? 0) + 16) / 32), T.z);
}

/** circlerange(T, 1): the turf and the four beside it */
function circleRange1(T: Turf): Turf[] {
  return [T, world.turfAt(T.x, T.y + 1, T.z), world.turfAt(T.x + 1, T.y, T.z), world.turfAt(T.x, T.y - 1, T.z), world.turfAt(T.x - 1, T.y, T.z)].filter((t): t is Turf => !!t);
}

/** /mob/living/simple_animal/hostile/guardian/beam */
class LightningGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/beam";
  summonerchain: Beam | null = null;
  enemychains: Beam[] = [];
  successfulshocks = 0;

  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (r && t instanceof Living && t !== this && t !== this.summoner) {
      this.cleardeletedchains();
      if (this.enemychains.some((B) => B.target === t)) return r; // oh this guy already HAS a chain, let's not chain again
      if (this.enemychains.length > 2) {
        const C = pick(this.enemychains);
        C.end();
        this.enemychains.splice(this.enemychains.indexOf(C), 1);
      }
      this.enemychains.push(this.chainTo(t, 70, 7));
    }
    return r;
  }

  override destroy() {
    this.removechains();
    super.destroy();
  }

  override manifest(forced = false): boolean {
    const r = super.manifest(forced);
    if (r) {
      if (this.summoner) this.summonerchain = this.chainTo(this.summoner, Infinity, Infinity);
      this.shockLoop();
    }
    return r;
  }

  /** Manifest()'s loop while deployed, three deciseconds apart (SLEEP_CHECK_DEATH) */
  private shockLoop() {
    if (this.loc === this.summoner) return;
    if (this.successfulshocks > 5) this.successfulshocks = 0;
    if (this.shockallchains()) this.successfulshocks++;
    this.addTimer(() => {
      if (!this.destroyed && this.stat !== Stat.Dead) this.shockLoop();
    }, 3);
  }

  override recall(forced = false): boolean {
    const r = super.recall(forced);
    if (r) this.removechains();
    return r;
  }

  private chainTo(target: Atom, time: number, maxdistance: number): Beam {
    return beam(this, target, `lightning${rand(1, 12)}`, "icons/effects/beam.dmi", time, maxdistance, "/obj/effect/ebeam/chain");
  }

  private cleardeletedchains() {
    if (this.summonerchain?.destroyed) this.summonerchain = null;
    this.enemychains = this.enemychains.filter((B) => !B.destroyed);
  }

  private shockallchains(): number {
    let shocked = 0;
    this.cleardeletedchains();
    if (this.summoner) {
      if (!this.summonerchain) this.summonerchain = this.chainTo(this.summoner, Infinity, Infinity);
      shocked += this.chainshock(this.summonerchain);
    }
    for (const B of this.enemychains) shocked += this.chainshock(B);
    return shocked;
  }

  private removechains() {
    if (this.summonerchain) {
      this.summonerchain.end();
      this.summonerchain = null;
    }
    for (const B of this.enemychains) B.end();
    this.enemychains = [];
  }

  private chainshock(B: Beam): number {
    let shocked = 0;
    const turfs = new Set<Turf>();
    for (const chainpart of B.elements) {
      if (chainpart.destroyed || !chainpart.x || !chainpart.y || !chainpart.z) continue;
      const T = turfPixel(chainpart);
      if (!T) continue;
      turfs.add(T);
      if (T !== B.origin.getTurf() && T !== B.target.getTurf()) for (const TU of circleRange1(T)) turfs.add(TU);
    }
    for (const T of turfs) {
      for (const L of [...T.contents]) {
        if (!(L instanceof Living) || L.stat === Stat.Dead || L === this || L === this.summoner) continue;
        if (this.hasmatchingsummoner(L)) continue; // if the summoner matches don't hurt them
        if (this.successfulshocks > 4) {
          if (L instanceof Carbon) {
            if (L instanceof Human) L.electrocutionAnimation(20);
            L.jitteriness += 1000;
            L.doJitterAnimation(L.jitteriness);
            L.stuttering += 1;
            L.addTimer(() => (L.jitteriness = Math.max(L.jitteriness - 990, 10)), 20);
          }
          L.visibleMessage(`<span class='danger'>${e(L.name)} was shocked by the lightning chain!</span>`, "<span class='userdanger'>You are shocked by the lightning chain!</span>", "<span class='italics'>You hear a heavy electrical crack.</span>");
        }
        L.adjustFireLoss(1.2); // adds up very rapidly
        shocked = 1;
      }
    }
    return shocked;
  }
}

registerType("/mob/living/simple_animal/hostile/guardian/beam", LightningGuardian);
