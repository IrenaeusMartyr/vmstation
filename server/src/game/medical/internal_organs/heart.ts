// The heart (modules/surgery/organs/heart.dm). A beating heart keeps the blood moving; a stopped one is cardiac
// arrest, handled by the human's handle_heart(). The heartbeat in the owner's ears slows in critical condition and
// races while they shake. Cybernetic hearts carry an emergency dose of epinephrine and stop when EMPed.
import { world } from "../../../engine/world";
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { Stat } from "../../../engine/mob";
import { Trait, SPECIES_TRAIT } from "../../../engine/traits";
import { registerType } from "../../../engine/registry";
import { Carbon, Human } from "../../mobs/human";
import { Organ, ORGAN_FAILING, ORGAN_SYNTHETIC, STANDARD_ORGAN_HEALING, STANDARD_ORGAN_DECAY, getOrgan } from "../organs";
import { prob } from "../../util";
import { playSoundLocal } from "../../../engine/sound";

/** beat: which heartbeat sound the owner is hearing */
export const BEAT_NONE = 0;
export const BEAT_FAST = 1;
export const BEAT_SLOW = 2;
const HEALTH_THRESHOLD_FULLCRIT = -30;

export class Heart extends Organ {
  override type = "/obj/item/organ/heart";
  override slot = "heart";
  override healingFactor = STANDARD_ORGAN_HEALING;
  /** Designed to fail about five minutes after death */
  override decayFactor = 5 * STANDARD_ORGAN_DECAY;
  beating = true;
  iconBase = "heart";
  beat = BEAT_NONE;
  /** So the failing code doesn't run over and over */
  failed = false;

  /** Kept for the code that asks whether a heart has stopped */
  get stopped() {
    return !this.beating;
  }
  set stopped(v: boolean) {
    if (v) this.stop();
    else this.restart();
  }

  override updateIconState() {
    this.iconState = `${this.iconBase}-${this.beating ? "on" : "off"}`;
  }

  /** Remove(): a heart left outside a body stops after twelve seconds */
  override remove(M: Carbon, special = false) {
    super.remove(M, special);
    if (!special) this.addTimer(() => this.stopIfUnowned(), 12000);
  }

  stopIfUnowned() {
    if (!this.owner) this.stop();
  }

  /** attack_self(): squeeze a stopped heart to make it beat again, for a few seconds */
  override attackSelf(user: Mob) {
    super.attackSelf(user);
    if (this.beating) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)} squeezes ${e(this.name)} to make it beat again!</span>`, `<span class='notice'>You squeeze ${e(this.name)} to make it beat again!</span>`);
    this.restart();
    this.addTimer(() => this.stopIfUnowned(), 8000);
  }

  stop() {
    this.beating = false;
    this.updateIcon();
    return true;
  }

  restart() {
    this.beating = true;
    this.updateIcon();
    return true;
  }

  override prepareEat() {
    const S = super.prepareEat();
    if (S) S.iconState = "heart-off";
    return S;
  }

  /** on_life(): the heartbeat in the owner's ears, and a heart attack once it has failed */
  override onLife() {
    super.onLife();
    const H = this.owner;
    if (!H) return;
    if (H.client && this.beating) {
      this.failed = false;
      const play = (file: string) => playSoundLocal(H, H.getTurf(), file, 40, false, { channel: "heartbeat", loop: true });
      const stop = () => H.client?.sendSound({ file: "", volume: 0, channel: "heartbeat", stop: true });
      if (H.health <= H.critThreshold && this.beat !== BEAT_SLOW) {
        this.beat = BEAT_SLOW;
        play("sound/health/slowbeat");
        H.toChat("<span class='notice'>You feel your heart slow down...</span>");
      }
      if (this.beat === BEAT_SLOW && H.health > H.critThreshold) {
        stop();
        this.beat = BEAT_NONE;
      }
      if (H.jitteriness) {
        if (H.health > HEALTH_THRESHOLD_FULLCRIT && (!this.beat || this.beat === BEAT_SLOW)) {
          play("sound/health/fastbeat");
          this.beat = BEAT_FAST;
        }
      } else if (this.beat === BEAT_FAST) {
        stop();
        this.beat = BEAT_NONE;
      }
    }
    // The heart broke: it stops beating, and death is imminent
    if (this.organFlags & ORGAN_FAILING) {
      if (H.stat === Stat.Conscious) H.visibleMessage(`<span class='danger'>${e(H.name)} clutches at their chest as if their heart is stopping!</span>`, "<span class='userdanger'>You feel a terrible pain in your chest, as if your heart has stopped!</span>");
      setHeartattack(H, true);
      this.failed = true;
    }
  }
}

/** Cybernetic hearts: an emergency dose of epinephrine when their owner falls unconscious, and EMPs stop them */
export class CyberneticHeart extends Heart {
  override type = "/obj/item/organ/heart/cybernetic";
  override organFlags = ORGAN_SYNTHETIC;
  doseAvailable = true;
  rid = "/datum/reagent/medicine/epinephrine";
  ramount = 10;
  override empAct(severity: number) {
    super.empAct(severity);
    this.stop();
  }
  override onLife() {
    super.onLife();
    const owner = this.owner;
    if (this.doseAvailable && owner && owner.stat === Stat.Unconscious && !owner.reagents.has(this.rid)) {
      owner.reagents.add(this.rid, this.ramount);
      this.usedDose();
    }
  }
  usedDose() {
    this.doseAvailable = false;
  }
}

/** The upgraded model makes a new dose five minutes after using one */
export class UpgradedCyberneticHeart extends CyberneticHeart {
  override type = "/obj/item/organ/heart/cybernetic/upgraded";
  override usedDose() {
    super.usedDose();
    this.addTimer(() => (this.doseAvailable = true), 300000);
  }
}

// ---- carbon/life.dm: heart attacks ----

/** needs_heart(): not with TRAIT_STABLEHEART, and not for species without blood */
export function needsHeart(C: Carbon): boolean {
  if (C.hasTrait(Trait.StableHeart)) return false;
  if (C instanceof Human && C.noBlood()) return false;
  return true;
}

/** can_heartattack(): needs a heart, and an organic one */
export function canHeartattack(C: Carbon): boolean {
  if (!needsHeart(C)) return false;
  const heart = getOrgan(C, "heart");
  return !!heart && !(heart.organFlags & ORGAN_SYNTHETIC);
}

/** undergoing_cardiac_arrest(): no beating heart, when one is needed */
export function undergoingCardiacArrest(C: Carbon): boolean {
  const heart = getOrgan(C, "heart");
  if (heart instanceof Heart && heart.beating) return false;
  return needsHeart(C);
}

/** set_heartattack() */
export function setHeartattack(C: Carbon, status: boolean) {
  if (!canHeartattack(C)) return false;
  const heart = getOrgan(C, "heart");
  if (!(heart instanceof Heart)) return false;
  heart.beating = !status;
  heart.updateIcon();
  return true;
}

/** human/handle_heart(): without a beating heart, the brain starves of oxygen and tissues die */
export function handleHeart(H: Human) {
  // HAS_TRAIT_FROM(src, TRAIT_NOBREATH, SPECIES_TRAIT)
  const weBreath = !H.traits.sourcesOf(Trait.NoBreath).includes(SPECIES_TRAIT);
  if (!undergoingCardiacArrest(H)) return;
  if (weBreath) {
    H.adjustOxyLoss(8);
    H.unconscious(8000);
  }
  // Tissues die without blood circulation
  H.adjustBruteLoss(2);
}
Human.handleHeartHook = handleHeart;
world.events.on("canHeartattack", (C: Carbon, out: { ok: boolean }) => void (out.ok = canHeartattack(C)));
world.events.on("setHeartattack", (C: Carbon, status: boolean) => void setHeartattack(C, status));

// The heart stops the heartbeat channel when its owner dies (carbon/Life(): stop_sound_channel(CHANNEL_HEARTBEAT))
world.events.on("mobDeath", (m: Mob) => {
  if (!(m instanceof Carbon)) return;
  const heart = getOrgan(m, "heart");
  if (heart instanceof Heart) heart.beat = BEAT_NONE;
});

registerType("/obj/item/organ/heart", Heart);
registerType("/obj/item/organ/heart/cybernetic", CyberneticHeart);
registerType("/obj/item/organ/heart/cybernetic/upgraded", UpgradedCyberneticHeart);

// human/electrocute_act(): a shock may restart a heart in cardiac arrest. Needs the heart, which can_heartattack()
// makes sure of (without one, this would runtime)
world.events.on("humanShocked", (H: Human, shockDamage: number, siemensCoeff: number, illusion: boolean) => {
  if (!undergoingCardiacArrest(H) || !canHeartattack(H) || illusion) return;
  if (shockDamage * siemensCoeff >= 1 && prob(25)) {
    const heart = getOrgan(H, "heart") as Heart;
    if (heart.restart() && H.stat === Stat.Conscious) H.toChat("<span class='notice'>You feel your heart beating again!</span>");
  }
});
