// The gorilla (simple_animal/hostile/gorilla): a dextrous jungle ape that throws or floors what it pummels and tears
// the limbs off whoever it has knocked out, stands up (and slows down) to carry things, can't fit a finger in a
// trigger guard, and leaves a brain behind when gibbed. It oogas now and then when a player drives it.
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import { Stat } from "../../../engine/mob";
import type { Item } from "../../../engine/item";
import type { Turf } from "../../../engine/turf";
import { registerType } from "../../../engine/registry";
import { world } from "../../../engine/world";
import { HostileAnimal } from "../simple";
import { Living } from "../living";
import { Carbon } from "../human";
import type { Bodypart } from "../bodyparts";
import { edgeTarget } from "../../effects/edge";
import { pick, prob, rand } from "../../util";

/** GORILLA_HANDS_LAYER */
const GORILLA_HANDS_LAYER = 1;

export class Gorilla extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/gorilla";
  override dextrous = true;
  /** Player oogas since the last sound */
  oogas = 0;

  /**
   * target_bodyparts(): the limbs it can tear off an unconscious carbon. Null when the target isn't an unconscious
   * carbon; otherwise every dismemberable part but the head and chest (possibly none)
   */
  targetBodyparts(theTarget: Atom | null): Bodypart[] | null {
    if (!(theTarget instanceof Carbon) || theTarget.stat < Stat.Unconscious) return null;
    return theTarget.bodyparts.filter((BP) => BP.bodyZone !== "head" && BP.bodyZone !== "chest" && BP.dismemberable);
  }

  /** AttackingTarget(): limbs off the unconscious; anyone else is thrown back or, now and then, knocked down */
  override attackTarget(t: Atom): boolean {
    if (this.client) this.oogaooga();
    const parts = this.targetBodyparts(t);
    if (parts) {
      if (!parts.length) return false;
      pick(parts).dismember();
      return super.attackTarget(t);
    }
    const r = super.attackTarget(t);
    if (!r || !(t instanceof Living)) return r;
    if (prob(80)) t.throwAt(edgeTarget(t, this.dir), rand(1, 2), 7, this);
    else {
      t.paralyze(2000);
      this.visibleMessage(`<span class='danger'>${e(this.name)} knocks ${e(t.name)} down!</span>`);
    }
    return r;
  }

  /** CanAttack(): never monkeys, and only carbons with more than three limbs left to take; asked of its current target */
  override canAttack(theTarget: Atom | null): boolean {
    const parts = this.targetBodyparts(this.target);
    return super.canAttack(theTarget) && !theTarget?.isType("/mob/living/carbon/monkey") && (!parts || parts.length > 3);
  }

  /** CanSmashTurfs(): walls only */
  override canSmashTurfs(T: Turf): boolean {
    return T.isType("/turf/closed/wall");
  }

  /** gib(): the brain comes out, with the mind in it */
  override gib(noBrain = false, noOrgans = false, noBodyparts = false) {
    if (!noBrain) {
      const B = world.spawn<Living>("/mob/living/brain", this.getTurf());
      B.name = this.realName;
      B.realName = this.realName;
      this.mind?.transferTo(B);
    }
    super.gib(noBrain, noOrgans, noBodyparts);
  }

  /** handle_automated_speech(): it hoots when it talks */
  override handleAutomatedSpeech(override = false) {
    if (this.speakChance && (override || prob(this.speakChance))) this.playSound("sound/creatures/gorilla.ogg", 50);
    super.handleAutomatedSpeech(override);
  }

  /** can_use_guns(): far too meaty */
  override canUseGuns(_G: Item): boolean {
    this.toChat("<span class='warning'>Your meaty finger is much too large for the trigger guard!</span>");
    return false;
  }

  /** oogaooga(): every few player attacks, a hoot */
  oogaooga() {
    this.oogas++;
    if (this.oogas >= rand(2, 6)) {
      this.playSound("sound/creatures/gorilla.ogg", 50);
      this.oogas = 0;
    }
  }

  /** update_inv_hands(): standing up, and slower, while it holds anything */
  override updateInhands() {
    const standing = this.held.some((I) => !!I);
    if (this.stat !== Stat.Dead) {
      this.iconState = standing ? "standing" : "crawling";
      // Gorillas are slow when standing up
      this.speed = standing ? 300 : 100;
    }
    super.updateInhands();
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (!this.held.some((I) => !!I)) return o;
    for (const [i, hand] of [[1, "r"], [0, "l"]] as const) {
      const I = this.held[i];
      if (!I) continue;
      for (const ov of I.inhandOverlays(hand)) o.push({ ...ov, layer: GORILLA_HANDS_LAYER, py: (ov.py ?? 0) - 1 });
    }
    o.push({ icon: this.icon, state: "standing_overlay" });
    return o;
  }
}

registerType("/mob/living/simple_animal/hostile/gorilla", Gorilla);
