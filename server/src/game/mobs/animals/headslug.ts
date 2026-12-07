// The headslug, ported from mob/living/simple_animal/hostile/headcrab.dm: what's left of a changeling after Last
// Resort. It lays an egg in a corpse, and the egg grows into a monkey that carries the changeling on.
import { escapeHtml } from "../../../engine/atom";
import type { Atom } from "../../../engine/atom";
import { Stat } from "../../../engine/mob";
import { Trait } from "../../../engine/traits";
import { registerType } from "../../../engine/registry";
import { world } from "../../../engine/world";
import { Carbon, Human } from "../human";
import type { Living } from "../living";
import { HostileAnimal } from "../simple";
import { Organ } from "../../medical/organs";
import { BodyEgg } from "../../antag/xeno_organs";
import { Changeling, XenobioChangeling } from "../../antag/changeling";
import { HumanForm } from "../../antag/changeling_powers";
import type { Mind } from "../../mind";

const e = escapeHtml;
/** EGG_INCUBATION_TIME: the egg's processing ticks before it hatches */
const EGG_INCUBATION_TIME = 120;

/** /mob/living/simple_animal/hostile/headcrab */
export class Headslug extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/headcrab";
  override attacksDead = true;
  /** The changeling's mind, if this headslug came from one */
  origin: Mind | null = null;
  private eggLain = false;

  /** Infect(): the egg goes into the victim, with the organs the headslug carried */
  private infect(victim: Carbon): void {
    const egg = world.spawn<ChangelingEgg>("/obj/item/organ/body_egg/changeling_egg", victim.getTurf());
    egg.insert(victim);
    // Without a changeling behind it, whoever controls the slug comes back from the egg
    egg.origin = this.origin ?? this.mind;
    for (const I of this.contents) if (I instanceof Organ) I.forceMove(egg);
    this.visibleMessage(`<span class='warning'>${e(this.name)} plants something in ${e(victim.name)}'s flesh!</span>`, `<span class='danger'>We inject our egg into ${e(victim.name)}'s body!</span>`);
    this.eggLain = true;
  }

  /** AttackingTarget(): biting a corpse that isn't a monkey plants the egg */
  private afterAttacking(target: Atom): void {
    if (this.eggLain || !(target instanceof Carbon) || target.isType("/mob/living/carbon/monkey") || target.stat !== Stat.Dead) return;
    // Changeling eggs can survive in aliens
    if (target.hasTrait(Trait.XenoHost)) {
      this.toChat("<span class='userdanger'>A foreign presence repels us from this body. Perhaps we should try to infest another?</span>");
      return;
    }
    this.infect(target);
    this.toChat("<span class='userdanger'>With our egg laid, our death approaches rapidly...</span>");
    this.addTimer(() => this.death(), 100);
  }

  override unarmedAttackSpecial(target: Atom): boolean {
    const handled = super.unarmedAttackSpecial(target);
    if (handled) this.afterAttacking(target);
    return handled;
  }

  override attackTarget(t: Living): void {
    super.attackTarget(t);
    this.afterAttacking(t);
  }
}

/** /obj/item/organ/body_egg/changeling_egg: grows in a dead body, and hatches as a monkey */
export class ChangelingEgg extends BodyEgg {
  override type = "/obj/item/organ/body_egg/changeling_egg";
  origin: Mind | null = null;
  private time = 0;

  override eggProcess(): void {
    // Changeling eggs grow in dead people
    this.time++;
    if (this.time < EGG_INCUBATION_TIME) return;
    const host = this.owner;
    if (!host) return;
    this.pop(host);
    this.remove(host);
    this.qdel();
  }

  /** Pop(): the monkey bursts out with the changeling in it, if it can come back */
  private pop(host: Carbon): void {
    const M = world.spawn<Carbon>("/mob/living/carbon/monkey", host);
    for (const I of [...this.contents]) if (I instanceof Organ) I.insert(M, true);
    const origin = this.origin;
    if (origin && (!origin.current || origin.current.stat === Stat.Dead)) {
      origin.transferTo(M, true);
      let C = origin.hasAntagDatum(Changeling);
      if (!C) C = origin.addAntagDatum(new XenobioChangeling());
      if (C) {
        if (host instanceof Human && C.canAbsorbDna(host)) C.addNewProfile(host);
        C.purchasedPowers.push(new HumanForm());
        C.regainPowers();
      }
    }
    host.gib();
  }
}

registerType("/mob/living/simple_animal/hostile/headcrab", Headslug);
registerType("/obj/item/organ/body_egg/changeling_egg", ChangelingEgg);
