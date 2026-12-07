// Zombies, from species_types/zombies.dm and modules/zombie: the romerol tumour (zombie infection organ) that
// raises its host when they die, infectious zombies with their claws, which infect people and feast on the dead,
// regenerate after a while without being hurt and shrug off long stuns, and romerol itself. The high-functioning
// zombie (the Halloween species) is in species.ts.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Stat, Intent } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { Human } from "./human";
import { Living } from "./living";
import { addSpecies, speciesBase, getSpecies } from "./species";
import { Organ, getOrgan } from "../medical/organs";
import { Reagent, ReagentMethod, registerReagent } from "../reagents/reagent";
import { findGhost } from "../medical/medical";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";

const NODROP = 2;
const REGENERATION_DELAY = 60;
const SPOOKS = ["sound/hallucinations/growl1.ogg", "sound/hallucinations/growl2.ogg", "sound/hallucinations/growl3.ogg", "sound/hallucinations/veryfar_noise.ogg", "sound/hallucinations/wail.ogg"];
/** NOZOMBIE: species the claws can't infect */
const NOZOMBIE = new Set(["zombie", "memezombies"]);
export const isZombie = (m: Atom) => m instanceof Human && (m.speciesId === "zombie" || m.speciesId === "memezombies");

// ---- the romerol tumour ----
export class ZombieInfection extends Organ {
  override type = "/obj/item/organ/zombie_infection";
  override slot = "zombie_infection";
  override zone = "head";
  causesDamage = true;
  oldSpecies = "human";
  livingTransformationTime = 30;
  convertsLiving = false;
  reviveTimeMin = 450;
  reviveTimeMax = 700;
  rising = false;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/organ/zombie_infection/nodamage")) this.causesDamage = false;
    this.addTimer(() => this.tick(), 20);
  }
  get host(): Human | null {
    return this.loc instanceof Human ? this.loc : null;
  }
  /** process(): it makes you sick, and once you're dead it gets to work */
  tick() {
    if (this.destroyed) return;
    this.addTimer(() => this.tick(), 20);
    const owner = this.host;
    if (!owner) return;
    if (this.causesDamage && !isZombie(owner) && owner.stat !== Stat.Dead) {
      owner.adjustToxLoss(1);
      if (prob(10)) owner.toChat("<span class='danger'>You feel sick...</span>");
    }
    if (this.rising) return;
    if (owner.stat !== Stat.Dead && !this.convertsLiving) return;
    if (!getOrgan(owner, "brain")) return;
    if (!isZombie(owner)) owner.toChat("<span class='cultlarge'>You can feel your heart stopping, but something isn't right... life has not abandoned your broken form. You can only feel a deep and immutable hunger that not even death can stop, you will rise again!</span>");
    this.rising = true;
    this.addTimer(() => this.zombify(), rand(this.reviveTimeMin, this.reviveTimeMax));
  }
  /** zombify(): up they get */
  zombify() {
    this.rising = false;
    const owner = this.host;
    if (!owner || (!this.convertsLiving && owner.stat !== Stat.Dead)) return;
    if (!isZombie(owner)) {
      this.oldSpecies = owner.speciesId;
      owner.setSpecies("memezombies");
    }
    const standUp = owner.stat === Stat.Dead || owner.stat === Stat.Unconscious;
    // fully healed the first time they rise
    owner.fullyHeal();
    owner.revive(true);
    if (owner.stat === Stat.Dead) return;
    // grab_ghost()
    const ghost = findGhost(owner);
    if (ghost && ghost.mob !== owner) ghost.setMob(owner);
    owner.visibleMessage(`<span class='danger'>${e(owner.name)} suddenly convulses, as they${standUp ? " stagger to their feet and" : ""} gain a ravenous hunger in their eyes!</span>`, "<span class='alien'>You HUNGER!</span>");
    owner.playSound("sound/hallucinations/far_noise.ogg", 50, true);
    owner.jitteriness = Math.max(owner.jitteriness, this.livingTransformationTime);
    owner.stun(this.livingTransformationTime);
    owner.toChat("<span class='alertalien'>You are now a zombie! Do not seek to be cured, do not help any non-zombies in any way, do not harm your zombie brethren and spread the disease by killing others. You are a creature of hunger and violence.</span>");
    log(LogCategory.Game, `${owner.ckey ?? "npc"}/${owner.realName} rose as a zombie`);
  }
  /** on_find(): what the surgeon sees */
  override onFind(finder: Mob) {
    finder.toChat("<span class='warning'>Inside the head is a disgusting black web of pus and viscera, bound tightly around the brain like some biological harness.</span>");
  }
  /** Remove(): pulling it out turns a zombie back */
  override onRemove(h: Human) {
    this.rising = false;
    if (isZombie(h) && this.oldSpecies) h.setSpecies(this.oldSpecies);
  }
}
registerType("/obj/item/organ/zombie_infection", ZombieInfection);

/** Put a tumour in someone who doesn't have one */
export function zombieInfect(h: Human, nodamage = false) {
  if (getOrgan(h, "zombie_infection")) return null;
  return world.spawn<ZombieInfection>(nodamage ? "/obj/item/organ/zombie_infection/nodamage" : "/obj/item/organ/zombie_infection", h);
}
/** try_to_zombie_infect() */
export function tryToZombieInfect(target: Human) {
  if (NOZOMBIE.has(target.speciesId)) return;
  zombieInfect(target);
}

// ---- the claws ----
export class ZombieHand extends Item {
  override type = "/obj/item/zombie_hand";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    // these are intentionally inverted
    this.iconState = slot === "r_hand" ? "bloodhand_left" : "bloodhand_right";
    this.updateIcon();
  }
  override attack(target: Mob, user: Mob) {
    const r = super.attack(target, user);
    if (target instanceof Human) tryToZombieInfect(target);
    else if (target instanceof Living) this.checkFeast(target, user);
    return r;
  }
  /** check_feast(): eat the dead to heal */
  checkFeast(target: Living, user: Mob) {
    if (target.stat !== Stat.Dead || !(user instanceof Living)) return;
    const hp = target.maxHealth;
    target.gib();
    user.adjustBruteLoss(-hp);
    user.adjustToxLoss(-hp);
    user.adjustFireLoss(-hp);
    user.adjustCloneLoss(-hp);
    world.events.emit("adjustOrganLoss", user, "brain", -hp);
    if (user instanceof Human) user.nutrition = Math.min(user.nutrition + hp, 550);
  }
}
registerType("/obj/item/zombie_hand", ZombieHand);

// ---- infectious zombies ----
const regenCooldown = new WeakMap<Human, number>();
function giveClaws(h: Human) {
  for (const i of [...h.held]) if (i && !(i instanceof ZombieHand)) h.dropItem(i);
  for (let n = h.held.filter((i) => i instanceof ZombieHand).length; n < 2; n++) h.putInHands(world.spawn<Item>("/obj/item/zombie_hand", h));
}
function removeClaws(h: Human) {
  for (const i of [...h.held]) if (i instanceof ZombieHand) {
    i.itemFlags &= ~NODROP;
    h.unequip(i, true);
    i.qdel();
  }
}
const base = getSpecies("zombie");
addSpecies(speciesBase({
  ...base,
  id: "memezombies",
  name: "Infectious Zombie",
  limbsId: "zombie",
  // 120 damage to KO a zombie, which kills it
  armor: 20,
  speedMod: 1.6,
  mutantEyes: "/obj/item/organ/eyes/night_vision/zombie",
  onGain: (h) => {
    base.onGain?.(h);
    giveClaws(h);
    if (!getOrgan(h, "zombie_infection")) zombieInfect(h);
  },
  onLose: (h) => {
    removeClaws(h);
    base.onLose?.(h);
  },
  life: (h) => {
    // THE SUFFERING MUST FLOW
    h.intent = Intent.Harm;
    if (h.held.filter((i) => i instanceof ZombieHand).length < 2 && !h.missingLimbs.has("l_arm") && !h.missingLimbs.has("r_arm")) giveClaws(h);
    // they never really die: they fall down until they regenerate enough to get back up
    if ((regenCooldown.get(h) ?? -1) < world.time) {
      let amt = 1;
      if (h.health <= h.critThreshold) amt *= 2;
      h.adjustBruteLoss(-amt);
      h.adjustFireLoss(-amt);
      h.adjustToxLoss(-amt);
    }
    if (h.health > h.critThreshold && prob(4)) h.playSound(pick(SPOOKS), 50, true, 10);
  },
  // spec_death(): died so hard it stopped being a zombie
  onDeath: (h) => {
    getOrgan(h, "zombie_infection")?.qdel();
  },
}));
/** apply_damage(): getting hurt holds off the regeneration */
world.events.on("mobDamaged", (m: Mob) => {
  if (m instanceof Human && m.speciesId === "memezombies") regenCooldown.set(m, world.time + REGENERATION_DELAY);
});
/** spec_stun(): no stun lasts more than two seconds */
world.events.on("mobStunned", (m: Mob, ds: number) => {
  if (!(m instanceof Human) || m.speciesId !== "memezombies" || ds <= 20) return;
  const l = m as Human & { stunnedUntil: number; knockdownUntil?: number; paralyzedUntil: number };
  const cap = Date.now() + 2000;
  for (const k of ["stunnedUntil", "knockdownUntil", "paralyzedUntil"] as const) if ((l[k] ?? 0) > cap) l[k] = cap;
});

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
void Trait;
