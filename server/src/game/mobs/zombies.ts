// Zombies, from species_types/zombies.dm and modules/zombie: the romerol tumour (zombie infection organ) that
// raises its host when they die, infectious zombies with their claws, which infect people and feast on the dead,
// regenerate after a while without being hurt and shrug off long stuns, and romerol itself. The high-functioning
// zombie (the Halloween species) is in species.ts.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Stat, Intent, NODROP } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { TimerFlag, deltimer, type TimerId } from "../../engine/datum";
import { Human, NUTRITION_LEVEL_FULL, type Carbon } from "./human";
import { Living, type DamageKind } from "./living";
import { ZombieSpecies, registerSpecies, type Species } from "./species";
import { SpeciesTrait } from "./species_defines";
import { healOverallDamage, type Bodypart } from "./bodyparts";
import { grabGhost } from "./observer";
import { Organ, getOrgan } from "../medical/organs";
import { Reagent, ReagentMethod, registerReagent } from "../reagents/reagent";
import { pick, prob, rand, pThey, pTheir } from "../util";

/** After taking damage, how long it takes for automatic regeneration to begin */
const REGENERATION_DELAY = 6000;
const SPOOKS = ["sound/hallucinations/growl1.ogg", "sound/hallucinations/growl2.ogg", "sound/hallucinations/growl3.ogg", "sound/hallucinations/veryfar_noise.ogg", "sound/hallucinations/wail.ogg"];

// ---- the romerol tumour (zombie/organs.dm) ----
/** GLOB.zombie_infection_list */
export const zombieInfectionList = new Set<ZombieInfection>();

/** /obj/item/organ/zombie_infection */
export class ZombieInfection extends Organ {
  override type = "/obj/item/organ/zombie_infection";
  override slot = "zombie_infection";
  override zone = "head";
  causesDamage = true;
  oldSpecies = "/datum/species/human";
  livingTransformationTime = 3000;
  convertsLiving = false;
  reviveTimeMin = 45000;
  reviveTimeMax = 70000;
  timerId: TimerId | null = null;
  override initialize() {
    super.initialize();
    zombieInfectionList.add(this);
  }
  override destroy() {
    zombieInfectionList.delete(this);
    super.destroy();
  }
  override remove(M: Carbon, special = false, noIdTransfer = false) {
    super.remove(M, special, noIdTransfer);
    if (M instanceof Human && isZombie(M) && this.oldSpecies) M.setSpecies(this.oldSpecies);
    if (this.timerId) deltimer(this.timerId);
  }
  override onFind(finder: Living) {
    finder.toChat("<span class='warning'>Inside the head is a disgusting black web of pus and viscera, bound tightly around the brain like some biological harness.</span>");
  }
  override process() {
    const owner = this.owner;
    if (!owner) return;
    if (getOrgan(owner, this.slot) !== this) this.remove(owner);
    if (this.causesDamage && !isZombie(owner) && owner.stat !== Stat.Dead) {
      owner.adjustToxLoss(1);
      if (prob(10)) owner.toChat("<span class='danger'>You feel sick...</span>");
    }
    if (this.timerId) return;
    if (owner.suiciding) return;
    if (owner.stat !== Stat.Dead && !this.convertsLiving) return;
    if (!getOrgan(owner, "brain")) return;
    if (!isZombie(owner)) owner.toChat("<span class='cultlarge'>You can feel your heart stopping, but something isn't right... life has not abandoned your broken form. You can only feel a deep and immutable hunger that not even death can stop, you will rise again!</span>");
    const reviveTime = rand(this.reviveTimeMin, this.reviveTimeMax);
    this.timerId = this.addTimer(() => this.zombify(), reviveTime, TimerFlag.Stoppable);
  }
  zombify() {
    this.timerId = null;
    const owner = this.owner;
    if (!(owner instanceof Human)) return;
    if (!this.convertsLiving && owner.stat !== Stat.Dead) return;
    if (!isZombie(owner)) {
      this.oldSpecies = owner.species.type;
      owner.setSpecies("/datum/species/zombie/infectious");
    }
    const standUp = owner.stat === Stat.Dead || owner.stat === Stat.Unconscious;
    // Fully heal the zombie's damage the first time they rise
    owner.setToxLoss(0, false);
    owner.setOxyLoss(0, false);
    healOverallDamage(owner, Infinity, Infinity, Infinity, null, true);
    if (!owner.revive()) return;
    grabGhost(owner);
    owner.visibleMessage(`<span class='danger'>${e(owner.name)} suddenly convulses, as ${pThey(owner)}${standUp ? ` stagger to ${pTheir(owner)} feet and` : ""} gain a ravenous hunger in ${pTheir(owner)} eyes!</span>`, "<span class='alien'>You HUNGER!</span>");
    owner.loc?.playSound("sound/hallucinations/far_noise.ogg", 50, true);
    owner.doJitterAnimation(this.livingTransformationTime);
    owner.stun(this.livingTransformationTime);
    owner.toChat("<span class='alertalien'>You are now a zombie! Do not seek to be cured, do not help any non-zombies in any way, do not harm your zombie brethren and spread the disease by killing others. You are a creature of hunger and violence.</span>");
  }
}
registerType("/obj/item/organ/zombie_infection", ZombieInfection);

/** new /obj/item/organ/zombie_infection(), or its nodamage kind, Insert()ed into someone who doesn't have one */
export function zombieInfect(h: Human, nodamage = false) {
  if (getOrgan(h, "zombie_infection")) return null;
  const infection = world.spawn<ZombieInfection>(nodamage ? "/obj/item/organ/zombie_infection/nodamage" : "/obj/item/organ/zombie_infection", null);
  infection.insert(h);
  return infection;
}
/** try_to_zombie_infect() */
export function tryToZombieInfect(target: Human) {
  // cannot infect any NOZOMBIE subspecies (such as high functioning zombies)
  if (target.species.has(SpeciesTrait.Nozombie)) return;
  zombieInfect(target);
}

// ---- the claws (zombie/items.dm) ----
/** /obj/item/zombie_hand */
export class ZombieHand extends Item {
  override type = "/obj/item/zombie_hand";
  iconLeft = "bloodhand_left";
  iconRight = "bloodhand_right";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    // these are intentionally inverted
    const i = user.held.indexOf(this) + 1;
    this.iconState = !(i % 2) ? this.iconLeft : this.iconRight;
    this.updateIcon();
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (!proximity) return;
    if (target instanceof Living) {
      if (target instanceof Human) tryToZombieInfect(target);
      else if (user instanceof Living) this.checkFeast(target, user);
    }
  }
  /** check_feast() */
  checkFeast(target: Living, user: Living) {
    if (target.stat !== Stat.Dead) return;
    const hpGained = target.maxHealth;
    target.gib();
    // zero as argument for no instant health update
    user.adjustBruteLoss(-hpGained, false);
    user.adjustToxLoss(-hpGained, false);
    user.adjustFireLoss(-hpGained, false);
    user.adjustCloneLoss(-hpGained, false);
    user.updateHealth();
    user.adjustOrganLoss("brain", -hpGained); // Zom Bee gibbers "BRAAAAISNSs!1!"
    if (user instanceof Human) user.setNutrition(Math.min(user.nutrition + hpGained, NUTRITION_LEVEL_FULL));
  }
}
registerType("/obj/item/zombie_hand", ZombieHand);

// ---- species_types/zombies.dm ----
/** iszombie() */
export const isZombie = (m: unknown): boolean => m instanceof Human && m.species instanceof ZombieSpecies;

/** /datum/species/zombie/infectious */
export class InfectiousZombieSpecies extends ZombieSpecies {
  healRate = 1;
  regenCooldown = 0;
  override checkRoundstartEligible(): boolean {
    return false;
  }
  override specStun(_H: Human, amount: number): number {
    return Math.min(2000, amount);
  }
  override applyDamage(damage: number, damagetype: DamageKind = "brute", defZone: string | Bodypart | null = null, blocked = 0, H: Human, forced = false, spreadDamage = false): boolean {
    const r = super.applyDamage(damage, damagetype, defZone, blocked, H, forced, spreadDamage);
    if (r) this.regenCooldown = world.time + REGENERATION_DELAY;
    return r;
  }
  override specLife(C: Human) {
    super.specLife(C);
    C.intent = Intent.Harm; // THE SUFFERING MUST FLOW
    // Zombies never actually die, they just fall down until they regenerate enough to rise back up.
    // They must be restrained, beheaded or gibbed to stop being a threat.
    if (this.regenCooldown < world.time) {
      let healAmt = this.healRate;
      if (C.inCritical()) healAmt *= 2;
      healOverallDamage(C, healAmt, healAmt);
      C.adjustToxLoss(-healAmt);
    }
    if (!C.inCritical() && prob(4)) C.playSound(pick(SPOOKS), 50, true, 10);
  }
  // Congrats you somehow died so hard you stopped being a zombie
  override specDeath(gibbed: boolean, C: Human) {
    super.specDeath(gibbed, C);
    getOrgan(C, "zombie_infection")?.qdel();
  }
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    // Deal with the source of this zombie corruption
    //  Infection organ needs to be handled separately from mutant_organs
    //  because it persists through species transitions
    zombieInfect(C);
  }
}
registerSpecies("/datum/species/zombie/infectious", InfectiousZombieSpecies);

// ---- romerol: a silent tumour that only wakes up when you die ----
/** /datum/reagent/romerol */
class RomerolReagent extends Reagent {
  override type = "/datum/reagent/romerol";

  override reactionMob(H: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    // Silently add the zombie infection organ to be activated upon death
    if (H instanceof Human) {
      zombieInfect(H, true);
    }
    return super.reactionMob(H, method, reacVolume, showMessage, touchProtection);
  }
}
registerReagent(RomerolReagent);
