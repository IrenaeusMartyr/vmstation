// Changeling mutations, ported from modules/antagonists/changeling/powers/mutations.dm: the arm blade, the
// tentacle and the organic shield (an arm reformed into a weapon, and back again), and the organic space suit and
// chitinous armor (grown over the body, and cast off again).
import { parentOf } from "../../engine/typetree";
import { world } from "../../engine/world";
import { escapeHtml, BulletAct } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Mob } from "../../engine/mob";
import { Intent, NODROP } from "../../engine/mob";
import { classFor, registerType } from "../../engine/registry";
import { Item, type AttackType } from "../../engine/item";
import { dirOffset, dirTo } from "@vmstation/shared";
import { Carbon, Human, type SlotName } from "../mobs/human";
import { Living, GRAB_AGGRESSIVE } from "../mobs/living";
import { regenerateLimb } from "../mobs/bodyparts";
import { Clothing } from "../items/items";
import { Shield } from "../combat/shields";
import { MagicGun } from "../combat/magic";
import { Projectile } from "../combat/weapons";
import { beam, type Beam } from "../effects/beam";
import { Airlock } from "../machinery/airlock";
import { Computer } from "../machinery/computer";
import { Table } from "../objects/structures";
import { ChangelingPower } from "./changeling_powers";
import { lingOf, registerChangelingPower } from "./changeling";

const e = escapeHtml;
const RIPPING = "<span class='italics'>You hear organic matter ripping and tearing!</span>";
/** REAGENTS_METABOLISM */
const REAGENTS_METABOLISM = 0.4;

/** An item grown from a changeling's flesh, and the message it forms with */
interface GrownItem extends Item {
  formAround(user: Mob, silent: boolean): void;
}

const their = (m: Mob) => {
  const gender = (m as Mob & { gender?: string }).gender;
  return gender === "female" ? "her" : gender === "male" ? "his" : "their";
};

// ---- organic weapons ----

/** /datum/action/changeling/weapon: an arm reformed into a weapon, or the weapon back into an arm */
abstract class OrganicWeapon extends ChangelingPower {
  override chemicalCost = 1000;
  override dnaCost = -1;
  protected silent = false;
  protected abstract readonly weaponType: string;
  protected abstract readonly weaponNameSimple: string;

  /** Using it again with the weapon out turns it back into an arm */
  override async tryToSting(user: Mob, target: Mob | null): Promise<void> {
    for (const I of user.held) if (I && this.checkWeapon(user, I)) return;
    await super.tryToSting(user, target);
  }

  /** check_weapon(): reabsorbs the weapon if this is it */
  protected checkWeapon(user: Mob, handItem: Item): boolean {
    if (!handItem.isType(this.weaponType)) return false;
    // DROPDEL: gone as it leaves the hand
    user.unequip(handItem, true);
    handItem.qdel();
    if (!this.silent) {
      user.playSound("sound/effects/blobattack.ogg", 30, true);
      user.visibleMessage(`<span class='warning'>With a sickening crunch, ${e(user.name)} reforms ${their(user)} ${this.weaponNameSimple} into an arm!</span>`, `<span class='notice'>We assimilate the ${this.weaponNameSimple} back into our body.</span>`, RIPPING);
    }
    user.updateInhands();
    return true;
  }

  /** Grows the weapon in the active hand, regrowing the arm first if it's missing */
  protected growWeapon(user: Mob): GrownItem | null {
    if (!(user instanceof Carbon)) return null;
    const held = user.getActiveHeld();
    if (held && !user.dropItem(held)) {
      user.toChat(`<span class='warning'>${e(held.name)} is stuck to your hand, you cannot grow a ${this.weaponNameSimple} over it!</span>`);
      return null;
    }
    super.stingAction(user, null);
    // The arm comes back before it changes
    if (regenerateLimb(user, user.activeHand === 1 ? "r_arm" : "l_arm", true)) {
      user.visibleMessage(`<span class='warning'>${e(user.name)}'s missing arm reforms, making a loud, grotesque sound!</span>`, "<span class='userdanger'>Your arm regrows, making a loud, crunchy sound and giving you great pain!</span>", RIPPING);
      user.emote("scream");
    }
    const W = world.spawn<GrownItem>(this.weaponType, user.getTurf());
    W.formAround(user, this.silent);
    user.putInHands(W);
    if (!this.silent) user.playSound("sound/effects/blobattack.ogg", 30, true);
    return W;
  }

  protected override stingAction(user: Mob): boolean {
    return !!this.growWeapon(user);
  }

  override remove(user: Mob): void {
    for (const I of [...user.held]) if (I) this.checkWeapon(user, I);
    super.remove(user);
  }
}

/** /datum/action/changeling/weapon/arm_blade */
class ArmBladePower extends OrganicWeapon {
  name = "Arm Blade";
  override desc = "We reform one of our arms into a deadly blade. Costs 20 chemicals.";
  override helptext = "We may retract our armblade in the same manner as we form it. Cannot be used while in lesser form.";
  override buttonIconState = "armblade";
  override chemicalCost = 20;
  override dnaCost = 2;
  override reqHuman = true;
  protected readonly weaponType = "/obj/item/melee/arm_blade";
  protected readonly weaponNameSimple = "blade";
}

/** /obj/item/melee/arm_blade: cleaves people, tables and computers, and forces airlocks */
export class ArmBlade extends Item implements GrownItem {
  override type = "/obj/item/melee/arm_blade";
  /** Grown from a synthetic arm: it drops as a synthetic arm blade instead of being reabsorbed */
  canDrop = false;
  /** The false armblade sting's useless copy */
  fake = false;

  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }

  formAround(user: Mob, silent: boolean): void {
    if (silent) return;
    user.visibleMessage(`<span class='warning'>A grotesque blade forms around ${e(user.name)}'s arm!</span>`, "<span class='warning'>Our arm twists and mutates, transforming it into a deadly blade.</span>", RIPPING);
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean): void {
    super.afterAttack(target, user, proximity);
    if (!proximity) return;
    if (target instanceof Table) target.deconstruct(false);
    else if (target instanceof Computer) {
      // attack_alien()
      if (target.takeDamage(60, "brute", "melee", true)) target.playSound("sound/weapons/slash.ogg", 100, true);
    } else if (target instanceof Airlock) void this.forceAirlock(target, user);
  }

  /** Prying an airlock open, unless it would just open for us */
  private async forceAirlock(A: Airlock, user: Mob): Promise<void> {
    if (A.allowed(user) && A.hasPower()) return;
    if (A.locked) {
      user.toChat("<span class='warning'>The airlock's bolts prevent it from being forced!</span>");
      return;
    }
    if (A.hasPower()) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} jams ${e(this.name)} into the airlock and starts prying it open!</span>`, `<span class='warning'>We start forcing the ${e(A.name)} open.</span>`, "<span class='italics'>You hear a metal screeching sound.</span>");
      A.playSound("sound/machines/airlock_alien_prying.ogg", 100, true);
      if (!(await user.doAfter(100, A))) return;
    }
    user.visibleMessage(`<span class='warning'>${e(user.name)} forces the airlock to open with ${their(user)} ${e(this.name)}!</span>`, `<span class='warning'>We force the ${e(A.name)} to open.</span>`, "<span class='italics'>You hear a metal screeching sound.</span>");
    void A.open(2);
  }

  override dropped(user: Mob) {
    super.dropped(user);
    if (this.canDrop) world.spawn("/obj/item/melee/synthetic_arm_blade", user.getTurf());
    this.qdel();
  }
}

/** /obj/item/melee/arm_blade/false: dull and useless */
class FalseArmBlade extends ArmBlade {
  override type = "/obj/item/melee/arm_blade/false";
  override fake = true;
}

// ---- the tentacle ----

/** /datum/action/changeling/weapon/tentacle */
class TentaclePower extends OrganicWeapon {
  name = "Tentacle";
  override desc = "We ready a tentacle to grab items or victims with. Costs 10 chemicals.";
  override helptext = "We can use it once to retrieve a distant item. If used on living creatures, the effect depends on the intent: Help will simply drag them closer, Disarm will grab whatever they're holding instead of them, Grab will put the victim in our hold after catching it, and Harm will stun it, and stab it if we're also holding a sharp weapon. Cannot be used while in lesser form.";
  override buttonIconState = "tentacle";
  override chemicalCost = 10;
  override dnaCost = 2;
  override reqHuman = true;
  protected readonly weaponType = "/obj/item/gun/magic/tentacle";
  protected readonly weaponNameSimple = "tentacle";
  protected override silent = true;
}

/** /obj/item/gun/magic/tentacle: one shot, and it's gone */
class Tentacle extends MagicGun implements GrownItem {
  override type = "/obj/item/gun/magic/tentacle";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }

  formAround(user: Mob, silent: boolean): void {
    if (!silent) user.visibleMessage(`<span class='warning'>${e(user.name)}'s arm starts stretching inhumanly!</span>`, "<span class='warning'>Our arm twists and mutates, transforming it into a tentacle.</span>", RIPPING);
    else user.toChat("<span class='notice'>You prepare to extend a tentacle.</span>");
  }

  override shootWithEmptyChamber(user: Mob | null) {
    user?.toChat(`<span class='warning'>The ${e(this.name)} is not ready yet.</span>`);
  }

  override processChamber() {
    super.processChamber();
    if (this.charges === 0) this.qdel();
  }

  override dropped(user: Mob) {
    super.dropped(user);
    this.qdel();
  }
}

/** The turf one step from `from` towards `to` (get_step_towards()) */
function stepTowards(from: Atom, to: Atom): Turf | null {
  const [dx, dy] = dirOffset(dirTo(from.x, from.y, to.x, to.y));
  return world.turfAt(from.x + dx, from.y + dy, from.z);
}

/** /obj/item/projectile/tentacle: pulls items and people in, by the firer's intent */
class TentacleProjectile extends Projectile {
  override type = "/obj/item/projectile/tentacle";
  private chain: Beam | null = null;

  override fire(angle: number | null = null, directTarget: Atom | null = null) {
    if (this.firer) this.chain = beam(this.firer, this, "tentacle", "icons/effects/beam.dmi", Infinity, Infinity, "/obj/effect/ebeam", 1);
    super.fire(angle, directTarget);
  }

  /** tentacle_grab(): straight into an aggressive grab */
  private tentacleGrab(H: Human, C: Carbon): void {
    if (!H.adjacent(C)) return;
    if (H.getActiveHeld() && !H.getInactiveHeld()) H.swapHand();
    if (H.getActiveHeld()) return;
    H.startPulling(C);
    H.grabState = GRAB_AGGRESSIVE;
    C.visibleMessage(`<span class='danger'>${e(H.name)} has grabbed ${e(C.name)} aggressively!</span>`, `<span class='userdanger'>${e(H.name)} has grabbed you aggressively!</span>`, undefined, C);
  }

  /** tentacle_stab(): impaled on the first sharp thing in hand */
  private tentacleStab(H: Human, C: Carbon): void {
    if (!H.adjacent(C)) return;
    for (const I of H.held) {
      if (!I?.sharpness) continue;
      C.visibleMessage(`<span class='danger'>${e(H.name)} impales ${e(C.name)} with ${their(H)} ${e(I.name)}!</span>`, `<span class='userdanger'>${e(H.name)} impales you with ${their(H)} ${e(I.name)}!</span>`, undefined, C);
      C.applyDamage(I.force, "brute", "chest");
      if (I.hitsound) H.playSound(I.hitsound, 75, true);
      return;
    }
  }

  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const H = this.firer as Human;
    if (blocked >= 100) return BulletAct.Block;
    let result: BulletAct | false = false;
    if (target instanceof Item) {
      if (!target.anchored) {
        H.toChat(`<span class='notice'>You pull ${e(target.name)} towards yourself.</span>`);
        H.throwMode = true;
        target.throwAt(H, 10, 2, null);
        result = BulletAct.Hit;
      }
    } else if (target instanceof Living) {
      const L = target;
      // avoid double hits
      if (!L.anchored && !L.throwing) {
        const towards = stepTowards(H, L);
        if (L instanceof Carbon) {
          const C = L;
          const firerIntent = H instanceof Mob ? H.intent : Intent.Harm;
          switch (firerIntent) {
            case Intent.Help:
              C.visibleMessage(`<span class='danger'>${e(L.name)} is pulled by ${e(H.name)}'s tentacle!</span>`, `<span class='userdanger'>A tentacle grabs you and pulls you towards ${e(H.name)}!</span>`);
              if (towards) C.throwAt(towards, 8, 2, null);
              return BulletAct.Hit;
            case Intent.Disarm: {
              const I = C.getActiveHeld();
              if (I) {
                if (C.dropItem(I)) {
                  C.visibleMessage(`<span class='danger'>${e(I.name)} is yanked off ${e(C.name)}'s hand by ${e(this.name)}!</span>`, `<span class='userdanger'>A tentacle pulls ${e(I.name)} away from you!</span>`);
                  // grab the item as if you had hit it directly with the tentacle
                  this.onHit(I);
                  return BulletAct.Hit;
                }
                H.toChat(`<span class='warning'>You can't seem to pry ${e(I.name)} off ${e(C.name)}'s hands!</span>`);
                return BulletAct.Block;
              }
              H.toChat(`<span class='danger'>${e(C.name)} has nothing in hand to disarm!</span>`);
              return BulletAct.Hit;
            }
            case Intent.Grab:
              C.visibleMessage(`<span class='danger'>${e(L.name)} is grabbed by ${e(H.name)}'s tentacle!</span>`, `<span class='userdanger'>A tentacle grabs you and pulls you towards ${e(H.name)}!</span>`);
              if (towards) C.throwAt(towards, 8, 2, H, true, true, () => this.tentacleGrab(H, C));
              return BulletAct.Hit;
            case Intent.Harm:
              C.visibleMessage(`<span class='danger'>${e(L.name)} is thrown towards ${e(H.name)} by a tentacle!</span>`, `<span class='userdanger'>A tentacle grabs you and throws you towards ${e(H.name)}!</span>`);
              if (towards) C.throwAt(towards, 8, 2, H, true, true, () => this.tentacleStab(H, C));
              return BulletAct.Hit;
          }
        } else {
          L.visibleMessage(`<span class='danger'>${e(L.name)} is pulled by ${e(H.name)}'s tentacle!</span>`, `<span class='userdanger'>A tentacle grabs you and pulls you towards ${e(H.name)}!</span>`);
          if (towards) L.throwAt(towards, 8, 2, null);
          result = BulletAct.Hit;
        }
      }
    }
    return result;
  }

  override qdel() {
    this.chain?.end();
    this.chain = null;
    super.qdel();
  }
}

// ---- the organic shield ----

/** /datum/action/changeling/weapon/shield: stronger with every genome absorbed */
class OrganicShieldPower extends OrganicWeapon {
  name = "Organic Shield";
  override desc = "We reform one of our arms into a hard shield. Costs 20 chemicals.";
  override helptext = "Organic tissue cannot resist damage forever; the shield will break after it is hit too much. The more genomes we absorb, the stronger it is. Cannot be used while in lesser form.";
  override buttonIconState = "organic_shield";
  override chemicalCost = 20;
  override dnaCost = 1;
  override reqHuman = true;
  protected readonly weaponType = "/obj/item/shield/changeling";
  protected readonly weaponNameSimple = "shield";

  protected override stingAction(user: Mob): boolean {
    const changeling = lingOf(user);
    if (!changeling) return false;
    const S = this.growWeapon(user) as ChangelingShield | null;
    if (!S) return false;
    S.remainingUses = Math.round(changeling.absorbedCount * 3);
    return true;
  }
}

/** /obj/item/shield/changeling */
class ChangelingShield extends Shield implements GrownItem {
  override type = "/obj/item/shield/changeling";
  /** Set by the ability */
  remainingUses = 0;

  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }

  formAround(user: Mob): void {
    user.visibleMessage(`<span class='warning'>The end of ${e(user.name)}'s hand inflates rapidly, forming a huge shield-like mass!</span>`, "<span class='warning'>We inflate our hand into a strong shield.</span>", RIPPING);
  }

  /** hit_reaction(): every attack wears it down, and it goes back into the arm when it's spent */
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    if (this.remainingUses < 1) {
      if (this.loc instanceof Human) {
        const H = this.loc;
        H.visibleMessage(`<span class='warning'>With a sickening crunch, ${e(H.name)} reforms ${their(H)} shield into an arm!</span>`, "<span class='notice'>We assimilate our shield into our body</span>", RIPPING);
        H.unequip(this, true);
      }
      this.qdel();
      return false;
    }
    this.remainingUses--;
    return super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType);
  }

  override dropped(user: Mob) {
    super.dropped(user);
    this.qdel();
  }
}

// ---- organic suits ----

/** /datum/action/changeling/suit: a suit and helmet grown over the body, or cast off */
abstract class OrganicSuit extends ChangelingPower {
  override chemicalCost = 1000;
  override dnaCost = -1;
  protected abstract readonly helmetType: string;
  protected abstract readonly suitType: string;
  protected abstract readonly suitNameSimple: string;
  protected abstract readonly helmetNameSimple: string;
  /** The chemical regeneration it costs while worn */
  protected rechargeSlowdown = 0;
  protected bloodOnCastoff = false;

  /** Using it again casts the suit off */
  override async tryToSting(user: Mob, target: Mob | null): Promise<void> {
    if (this.checkSuit(user)) return;
    await super.tryToSting(user, target);
  }

  /** check_suit(): casts the suit off if we're wearing it */
  private checkSuit(user: Mob): boolean {
    const changeling = lingOf(user);
    if (!(user instanceof Human) || !changeling) return true;
    const H = user;
    if (!H.slots.wear_suit?.isType(this.suitType) && !H.slots.head?.isType(this.helmetType)) return false;
    H.visibleMessage(`<span class='warning'>${e(H.name)} casts off ${their(H)} ${this.suitNameSimple}!</span>`, `<span class='warning'>We cast off our ${this.suitNameSimple}.</span>`, "<span class='italics'>You hear the organic matter ripping and tearing!</span>");
    // DROPDEL: the flesh is gone once it's off
    for (const slot of ["head", "wear_suit"] as SlotName[]) {
      const I = H.slots[slot];
      if (!I) continue;
      H.unequip(I, true);
      I.qdel();
    }
    H.updateIcon();
    if (this.bloodOnCastoff) {
      world.events.emit("addSplatterFloor", H, H.getTurf(), false);
      H.playSound("sound/effects/splat.ogg", 50, true);
    }
    changeling.chemRechargeSlowdown -= this.rechargeSlowdown;
    return true;
  }

  override remove(user: Mob): void {
    if (!(user instanceof Human)) return;
    this.checkSuit(user);
    super.remove(user);
  }

  protected override stingAction(user: Mob): boolean {
    if (!(user instanceof Human)) return false;
    const suit = user.slots.wear_suit;
    const head = user.slots.head;
    if (suit && suit.itemFlags & NODROP) {
      user.toChat(`<span class='warning'>${e(suit.name)} is stuck to your body, you cannot grow a ${this.suitNameSimple} over it!</span>`);
      return false;
    }
    if (head && head.itemFlags & NODROP) {
      user.toChat(`<span class='warning'>${e(head.name)} is stuck on your head, you cannot grow a ${this.helmetNameSimple} over it!</span>`);
      return false;
    }
    super.stingAction(user, null);
    const T = user.getTurf();
    for (const I of [head, suit]) {
      if (!I) continue;
      user.unequip(I);
      I.forceMove(T);
    }
    const newSuit = world.spawn<GrownItem>(this.suitType, T);
    if (user.equipToSlot(newSuit, "wear_suit", true)) newSuit.formAround(user, false);
    else newSuit.qdel();
    const newHelmet = world.spawn<Item>(this.helmetType, T);
    if (!user.equipToSlot(newHelmet, "head", true)) newHelmet.qdel();
    lingOf(user)!.chemRechargeSlowdown += this.rechargeSlowdown;
    return true;
  }
}

/** /datum/action/changeling/suit/organic_space_suit */
class OrganicSpaceSuitPower extends OrganicSuit {
  name = "Organic Space Suit";
  override desc = "We grow an organic suit to protect ourselves from space exposure. Costs 20 chemicals.";
  override helptext = "We must constantly repair our form to make it space-proof, reducing chemical production while we are protected. Cannot be used in lesser form.";
  override buttonIconState = "organic_suit";
  override chemicalCost = 20;
  override dnaCost = 2;
  override reqHuman = true;
  protected readonly suitType = "/obj/item/clothing/suit/space/changeling";
  protected readonly helmetType = "/obj/item/clothing/head/helmet/space/changeling";
  protected readonly suitNameSimple = "flesh shell";
  protected readonly helmetNameSimple = "space helmet";
  protected override rechargeSlowdown = 0.5;
  protected override bloodOnCastoff = true;
}

/** /datum/action/changeling/suit/armor */
class ChitinousArmorPower extends OrganicSuit {
  name = "Chitinous Armor";
  override desc = "We turn our skin into tough chitin to protect us from damage. Costs 20 chemicals.";
  override helptext = "Upkeep of the armor requires a low expenditure of chemicals. The armor is strong against brute force, but does not provide much protection from lasers. Cannot be used in lesser form.";
  override buttonIconState = "chitinous_armor";
  override chemicalCost = 20;
  override dnaCost = 1;
  override reqHuman = true;
  protected readonly suitType = "/obj/item/clothing/suit/armor/changeling";
  protected readonly helmetType = "/obj/item/clothing/head/helmet/changeling";
  protected readonly suitNameSimple = "armor";
  protected readonly helmetNameSimple = "helmet";
  protected override rechargeSlowdown = 0.25;
}

/** The organic suits and helmets: stuck on, and gone once they come off */
const organicClothing = (Base: new () => Clothing) => class OrganicClothing extends Base implements GrownItem {
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }

  formAround(user: Mob): void {
    if (this.isType("/obj/item/clothing/suit/space/changeling")) user.visibleMessage(`<span class='warning'>${e(user.name)}'s flesh rapidly inflates, forming a bloated mass around ${their(user)} body!</span>`, "<span class='warning'>We inflate our flesh, creating a spaceproof suit!</span>", RIPPING);
    else if (this.isType("/obj/item/clothing/suit/armor/changeling")) user.visibleMessage(`<span class='warning'>${e(user.name)}'s flesh turns black, quickly transforming into a hard, chitinous mass!</span>`, "<span class='warning'>We harden our flesh, creating a suit of armor!</span>", RIPPING);
  }

  override dropped(user: Mob) {
    super.dropped(user);
    this.qdel();
  }
};

/** /obj/item/clothing/suit/space/changeling: keeps its wearer breathing */
class OrganicSpaceSuit extends organicClothing(Clothing) {
  override type = "/obj/item/clothing/suit/space/changeling";
  override initialize() {
    super.initialize();
    this.processTick();
  }

  /** process(): salbutamol, every SSobj tick it's worn */
  private processTick(): void {
    if (this.destroyed) return;
    if (this.loc instanceof Human) this.loc.reagents.add("/datum/reagent/medicine/salbutamol", REAGENTS_METABOLISM);
    this.addTimer(() => this.processTick(), 20);
  }
}

registerType("/obj/item/melee/arm_blade", ArmBlade);
registerType("/obj/item/melee/arm_blade/false", FalseArmBlade);
registerType("/obj/item/gun/magic/tentacle", Tentacle);
registerType("/obj/item/projectile/tentacle", TentacleProjectile);
registerType("/obj/item/shield/changeling", ChangelingShield);
registerType("/obj/item/clothing/suit/space/changeling", OrganicSpaceSuit);
for (const path of ["/obj/item/clothing/head/helmet/space/changeling", "/obj/item/clothing/suit/armor/changeling", "/obj/item/clothing/head/helmet/changeling"]) registerType(path, organicClothing(classFor(parentOf(path)!) as new () => Clothing));

for (const power of [ChitinousArmorPower, OrganicSpaceSuitPower, ArmBladePower, OrganicShieldPower, TentaclePower]) registerChangelingPower(power);
