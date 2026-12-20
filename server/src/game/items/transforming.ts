// Transforming weapons (items/melee/transforming.dm and energy.dm): toggled between two forms with their own force,
// throwforce, sound, attack verbs, icon and size, hitting harder at the factions they're the nemesis of, and cutting
// the clumsy who fumble them. Energy weapons glow, burn and light what they touch while on: the axe, the swords
// (sabers in a random colour, rainbow once a multitool's at them), the cyborgs' charge-hungry swords and saw, and the
// always-on energy blade. The cleaving saw (lavaland/necropolis_chests.dm) cleaves in an arc when open, attacks
// rapidly when closed, and makes fauna bleed; the blood-drunk miner's own is a weaker one
import { CARDINALS, turnDir } from "@vmstation/shared";
import { addFingerprint, makeBloodProof } from "../forensics";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item, WEIGHT_CLASS_BULKY, type AttackType } from "../../engine/item";
import { CLICK_CD_MELEE, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { hotspotExpose } from "../atmos/air";
import { doSparks } from "../effects/effects";
import { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { takeBodypartDamage } from "../mobs/bodyparts";
import type { Cyborg } from "../mobs/silicon";
import { addStacks, applyStatus, hasStatus } from "../status_effects";
import { pick, prob, pS, pTheir, pThey } from "../util";

/** /obj/item/melee/transforming */
export class TransformingWeapon extends Item {
  override type = "/obj/item/melee/transforming";
  active = false;
  /** Force when active */
  forceOn = 30;
  /** Bonus force dealt against certain factions */
  factionBonusForce = 0;
  throwforceOn = 20;
  iconStateOn = "axe1";
  hitsoundOn = "sound/weapons/blade1.ogg";
  attackVerbOn: string[] = ["attacked", "slashed", "stabbed", "sliced", "torn", "ripped", "diced", "cut"];
  attackVerbOff: string[] = ["attacked", "slashed", "stabbed", "sliced", "torn", "ripped", "diced", "cut"];
  /** Whether the faction damage bonus is active */
  bonusActive = false;
  /** Any mob with a faction in this list takes bonus damage and effects */
  nemesisFactions: string[] | null = null;
  wClassOn = WEIGHT_CLASS_BULKY;
  clumsyCheck = true;

  override initialize() {
    super.initialize();
    const verbs = this.active ? this.attackVerbOn : this.attackVerbOff;
    if (verbs.length) this.attackVerb = verbs;
  }

  override attackSelf(user: Mob) {
    if (this.transformWeapon(user)) this.clumsyTransformEffect(user);
  }

  /** attack(): the nemesis factions take the bonus force and its effects */
  override attack(target: Mob, user: Mob): unknown {
    let nemesisFaction = false;
    if (this.nemesisFactions?.length && target instanceof Living) {
      for (const F of (target as Living & { faction?: string[] }).faction ?? []) {
        if (!this.nemesisFactions.includes(F)) continue;
        nemesisFaction = true;
        this.force += this.factionBonusForce;
        this.nemesisEffects(user, target);
        break;
      }
    }
    const r = super.attack(target, user);
    if (nemesisFaction) this.force -= this.factionBonusForce;
    return r;
  }

  /** nemesis_effects() */
  nemesisEffects(_user: Mob, _target: Living) {}

  /** transform_weapon(): the other form, from the on vars or back to the initial ones */
  transformWeapon(user: Mob, supressMessageText = false): boolean {
    this.active = !this.active;
    const initial = resolvedVars(this.type);
    if (this.active) {
      this.force = this.forceOn;
      this.throwforce = this.throwforceOn;
      this.hitsound = this.hitsoundOn;
      this.throwSpeed = 4;
      if (this.attackVerbOn.length) this.attackVerb = this.attackVerbOn;
      this.iconState = this.iconStateOn;
      this.wClass = this.wClassOn;
    } else {
      this.force = Number(initial.force ?? 0);
      this.throwforce = Number(initial.throwforce ?? 0);
      this.hitsound = (initial.hitsound as string | null | undefined) ?? null;
      this.throwSpeed = Number(initial.throwSpeed ?? 2);
      if (this.attackVerbOff.length) this.attackVerb = this.attackVerbOff;
      this.iconState = String(initial.iconState ?? "");
      this.wClass = Number(initial.wClass ?? this.wClass);
    }
    this.transformMessages(user, supressMessageText);
    user.updateInhands();
    return true;
  }

  /** transform_messages() */
  transformMessages(user: Mob, supressMessageText: boolean) {
    // 35% volume rather than 50%, because deafness
    this.playSound(this.active ? "sound/weapons/saberon.ogg" : "sound/weapons/saberoff.ogg", 35, true);
    if (!supressMessageText) user.toChat(`<span class='notice'>${e(this.name)} ${this.active ? "is now active" : "can now be concealed"}.</span>`);
  }

  /** clumsy_transform_effect() */
  clumsyTransformEffect(user: Mob) {
    if (this.clumsyCheck && user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.toChat(`<span class='warning'>You accidentally cut yourself with ${e(this.name)}, like a doofus!</span>`);
      cutSelf(user, 5, 5);
    }
  }
}

/** take_bodypart_damage(): a limb's worth for carbons, plain damage for the rest */
function cutSelf(L: Living, brute: number, burn: number) {
  if (L instanceof Carbon) takeBodypartDamage(L, brute, burn);
  else {
    L.adjustBruteLoss(brute);
    L.adjustFireLoss(burn);
  }
}

/** /obj/item/melee/transforming/energy: lit, it glows and sets the air around it alight */
export class EnergyWeapon extends TransformingWeapon {
  override type = "/obj/item/melee/transforming/energy";
  brightnessOn = 3;
  itemColor: string | null = null;

  override initialize() {
    super.initialize();
    // add_blood_DNA(): energy blades never take blood
    makeBloodProof(this);
    if (this.active) {
      this.lightRange = this.brightnessOn;
      SSobj.processing.add(this);
    }
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  /** process(): open_flame() */
  process() {
    const T = this.getTurf();
    if (T) hotspotExpose(T, 700, 5);
  }

  override transformWeapon(user: Mob, supressMessageText = false): boolean {
    if (!super.transformWeapon(user, supressMessageText)) return false;
    if (this.active) {
      if (this.itemColor) this.iconState = `sword${this.itemColor}`;
      SSobj.processing.add(this);
      this.lightRange = this.brightnessOn;
    } else {
      SSobj.processing.delete(this);
      this.lightRange = 0;
    }
    return true;
  }

  override isHot(): number {
    return this.active ? this.heat : 0;
  }

  /** ignition_effect(): lit, a swing that just misses the nose */
  override ignitionEffect(A: Atom, user: Mob): string {
    if (!this.active) return "";
    const inMouth = user instanceof Carbon && (user as Carbon & { slots?: Record<string, Item | null> }).slots?.wear_mask ? `, barely missing ${pTheir(user)} nose` : "";
    const out = `<span class='warning'>${e(user.name)} swings ${pTheir(user)} ${e(this.name)}${inMouth}. ${pThey(user, true)} light${pS(user)} ${pTheir(user)} ${e(A.name)} in the process.</span>`;
    if (this.hitsound) this.playSound(this.hitsound, this.getClampedVolume(), true, -1);
    addFingerprint(this, user);
    return out;
  }
}

/** /obj/item/melee/transforming/energy/sword: its blade in its colour */
export class EnergySword extends EnergyWeapon {
  override type = "/obj/item/melee/transforming/energy/sword";
  override transformWeapon(user: Mob, supressMessageText = false): boolean {
    if (!super.transformWeapon(user, supressMessageText)) return false;
    if (this.active && this.itemColor) this.iconState = `sword${this.itemColor}`;
    return true;
  }
  /** hit_reaction(): only a lit blade parries */
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    return this.active ? super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType) : false;
  }
}

/** /obj/item/melee/transforming/energy/sword/cyborg: each lit hit costs the cyborg charge, and it goes out when there's none */
export class CyborgEnergySword extends EnergySword {
  override type = "/obj/item/melee/transforming/energy/sword/cyborg";
  hitcost = 50;
  override attack(target: Mob, user: Mob): unknown {
    const C = (user as Cyborg).cell;
    if (!C) return undefined;
    if (this.active && !C.use(this.hitcost)) {
      this.attackSelf(user);
      user.toChat("<span class='notice'>It's out of charge!</span>");
      return undefined;
    }
    return super.attack(target, user);
  }
}

/** /obj/item/melee/transforming/energy/sword/cyborg/saw: the medical Syndicate cyborgs' saw, put away unlit */
export class CyborgEnergySaw extends CyborgEnergySword {
  override type = "/obj/item/melee/transforming/energy/sword/cyborg/saw";
  override hitReaction(): boolean {
    return false;
  }
  /** cyborg_unequip() */
  override cyborgUnequip(user: Mob) {
    if (!this.active) return;
    this.transformWeapon(user, true);
  }
}

/** /obj/item/melee/transforming/energy/sword/saber: a random colour of blade, or every colour once hacked */
export class EnergySaber extends EnergySword {
  override type = "/obj/item/melee/transforming/energy/sword/saber";
  /** The colours it can be, by name, with their light colours */
  possibleColors: Record<string, string> = {};
  hacked = false;

  override initialize() {
    super.initialize();
    const names = Object.keys(this.possibleColors);
    if (names.length) {
      const setColor = pick(names);
      this.itemColor = setColor;
      this.lightColor = this.possibleColors[setColor];
    }
  }

  override process() {
    super.process();
    if (this.hacked) this.lightColor = this.possibleColors[pick(Object.keys(this.possibleColors))];
  }

  override attackBy(W: Item, user: Mob): boolean | Promise<boolean> {
    if (W.toolBehaviour !== "multitool") return super.attackBy(W, user);
    if (!this.hacked) {
      this.hacked = true;
      this.itemColor = "rainbow";
      user.toChat("<span class='warning'>RNBW_ENGAGE</span>");
      if (this.active) {
        this.iconState = "swordrainbow";
        user.updateInhands();
      }
    } else user.toChat("<span class='warning'>It's already fabulous!</span>");
    return true;
  }
}

/** /obj/item/melee/transforming/energy/blade: always on, sparking, and never turned off */
export class EnergyBlade extends EnergyWeapon {
  override type = "/obj/item/melee/transforming/energy/blade";
  override initialize() {
    super.initialize();
    doSparks(5, true, this);
  }
  override transformWeapon(_user: Mob, _supressMessageText = false): boolean {
    return false;
  }
}

/** /obj/item/melee/transforming/cleaving_saw */
export class CleavingSaw extends TransformingWeapon {
  override type = "/obj/item/melee/transforming/cleaving_saw";
  transformCooldown = 0;
  swiping = false;
  bleedStacksPerHit = 3;

  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>It is ${this.active ? "open, will cleave enemies in a wide arc and deal additional damage to fauna" : "closed, and can be used for rapid consecutive attacks that cause fauna to bleed"}.<br>Both modes will build up existing bleed effects, doing a burst of high damage if the bleed is built up high enough.<br>Transforming it immediately after an attack causes the next attack to come out faster.</span>`);
    return out;
  }

  /** transform_weapon(): not too often, and the next attack comes faster */
  override transformWeapon(user: Mob, supressMessageText = false): boolean {
    if (this.transformCooldown > world.time) return false;
    if (!super.transformWeapon(user, supressMessageText)) return false;
    this.transformCooldown = world.time + CLICK_CD_MELEE * 0.5;
    user.changeNextMove(CLICK_CD_MELEE * 0.25);
    return true;
  }

  override transformMessages(user: Mob, supressMessageText: boolean) {
    if (!supressMessageText) {
      if (this.active) user.toChat(`<span class='notice'>You open ${e(this.name)}. It will now cleave enemies in a wide arc and deal additional damage to fauna.</span>`);
      else user.toChat(`<span class='notice'>You close ${e(this.name)}. It will now attack rapidly and cause fauna to bleed.</span>`);
    }
    user.playSound("sound/magic/clockwork/fellowship_armory.ogg", 35, true, 0, { frequency: this.active ? 60000 : 90000 });
  }

  override clumsyTransformEffect(user: Mob) {
    if (user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.toChat(`<span class='warning'>You accidentally cut yourself with ${e(this.name)}, like a doofus!</span>`);
      cutSelf(user, 10, 0);
    }
  }

  /** melee_attack_chain(): closed, it attacks very rapidly */
  override meleeAttackChain(user: Mob, target: Atom, params?: Record<string, unknown>) {
    const r = super.meleeAttackChain(user, target, params);
    if (!this.active) user.changeNextMove(CLICK_CD_MELEE * 0.5);
    return r;
  }

  /** nemesis_effects(): the bleed builds */
  override nemesisEffects(_user: Mob, target: Living) {
    const B = hasStatus(target, "saw_bleed");
    if (!B) applyStatus(target, "saw_bleed", this.bleedStacksPerHit);
    else addStacks(B, this.bleedStacksPerHit);
  }

  /** attack(): closed, a plain hit without the fauna bonus; open, a cleave through everyone next to it towards the target */
  override attack(target: Mob, user: Mob): unknown {
    if (!this.active || this.swiping || !target.density || target.getTurf() === user.getTurf()) {
      if (!this.active) this.factionBonusForce = 0;
      const r = super.attack(target, user);
      if (!this.active) this.factionBonusForce = Number(resolvedVars(this.type).factionBonusForce ?? 0);
      return r;
    }
    const userTurf = user.getTurf();
    const targetTurf = target.getTurf();
    if (!userTurf || !targetTurf) return undefined;
    const dirToTarget = dirBetween(userTurf, targetTurf);
    this.swiping = true;
    // Towards the target first, so the animation goes the way that was clicked
    for (const i of [0, -45, 45]) {
      const T = userTurf.getStep(turnDir(dirToTarget, i));
      if (!T) continue;
      for (const L of [...T.contents]) if (L instanceof Living && user.adjacent(L) && L.density) this.meleeAttackChain(user, L);
    }
    this.swiping = false;
    return undefined;
  }
}

/** get_dir() between two turfs */
function dirBetween(a: Atom, b: Atom): number {
  const dx = Math.sign(b.x - a.x);
  const dy = Math.sign(b.y - a.y);
  return (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0) || CARDINALS[1];
}

/** /obj/item/melee/transforming/cleaving_saw/miner: a nerfed saw that shrugs off a stun as it swings */
export class MinerCleavingSaw extends CleavingSaw {
  override type = "/obj/item/melee/transforming/cleaving_saw/miner";
  override attack(target: Mob, user: Mob): unknown {
    if (target instanceof Living) target.addStunAbsorption("miner", 1000, Infinity);
    const r = super.attack(target, user);
    if (target instanceof Living) target.stunAbsorption.delete("miner");
    return r;
  }
}

registerType("/obj/item/melee/transforming", TransformingWeapon);
registerType("/obj/item/melee/transforming/energy", EnergyWeapon);
registerType("/obj/item/melee/transforming/energy/sword", EnergySword);
registerType("/obj/item/melee/transforming/energy/sword/cyborg", CyborgEnergySword);
registerType("/obj/item/melee/transforming/energy/sword/cyborg/saw", CyborgEnergySaw);
registerType("/obj/item/melee/transforming/energy/sword/saber", EnergySaber);
registerType("/obj/item/melee/transforming/energy/blade", EnergyBlade);
registerType("/obj/item/melee/transforming/cleaving_saw", CleavingSaw);
registerType("/obj/item/melee/transforming/cleaving_saw/miner", MinerCleavingSaw);
