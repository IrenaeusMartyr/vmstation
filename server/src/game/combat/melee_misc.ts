// Miscellaneous melee weapons (items/melee/misc.dm): the police baton, the telescopic baton (extend it in hand), and
// the syndicate contractor baton, which knock people down on a non-harm hit with a cooldown between; the officer's
// sabre (sheath sounds in its belt), and the Stinger, which poisons whoever it hits
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Trait } from "../../engine/traits";
import { log, LogCategory } from "../../log";
import { pTheir, pTheyre } from "../util";
import type { Organ } from "../medical/organs";
import { addFingerprint } from "../forensics";

const e = escapeHtml;

export class ClassicBaton extends Item {
  override type = "/obj/item/melee/classic_baton";
  cooldownCheck = 0;
  cooldown = 40;
  stunTimeCarbon = 60;
  stunTimeSilicon = 0.6;
  affectSilicon = false;
  onSound: string | null = null;
  onStunSound = "sound/effects/woodhit.ogg";
  stunAnimation = true;
  on = true;
  onIconState: string | null = null;
  offIconState: string | null = null;
  onItemState: string | null = null;
  forceOn = 0;
  forceOff = 0;
  weightClassOn = 3;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    for (const k of ["cooldown", "stunTimeCarbon", "stunTimeSilicon", "forceOn", "forceOff", "weightClassOn"] as const) if (v[k] !== undefined) this[k] = Number(v[k]);
    this.affectSilicon = !!v.affectSilicon;
    this.on = v.on !== false && v.on !== 0;
    this.onSound = (v.onSound as string | null) ?? null;
    this.onStunSound = String(v.onStunSound ?? this.onStunSound);
    this.onIconState = (v.onIconState as string | null) ?? null;
    this.offIconState = (v.offIconState as string | null) ?? null;
    this.onItemState = (v.onItemState as string | null) ?? null;
    // Derive stun time from multiplier
    this.stunTimeSilicon = this.stunTimeCarbon * this.stunTimeSilicon;
  }
  waitDescription(): string | null {
    return null;
  }
  additionalEffectsCarbon(_target: Living, _user: Mob | null) {}
  override async attack(target: Mob, user: Mob) {
    if (!this.on) return super.attack(target, user);
    if (user instanceof Living && user.hasTrait(Trait.Clumsy) && Math.random() < 0.5) {
      user.toChat("<span class ='danger'>You hit yourself over the head.</span>");
      user.paralyze(this.stunTimeCarbon * this.force);
      this.additionalEffectsCarbon(user, null);
      user.applyDamage(2 * this.force, "brute", "head");
      return;
    }
    if (target.isType("/mob/living/silicon/robot")) {
      if (user.intent !== Intent.Harm && this.affectSilicon && target instanceof Living) {
        target.paralyze(this.stunTimeSilicon);
        user.visibleMessage(`<span class='danger'>${e(user.name)} pulses ${e(target.name)}'s sensors with the baton!</span>`, `<span class='danger'>You pulse ${e(target.name)}'s sensors with the baton!</span>`);
        this.playSound(this.onStunSound, 100, true, -1);
        if (this.stunAnimation) user.doAttackAnimation(target, this);
        return;
      }
      return super.attack(target, user);
    }
    if (!(target instanceof Living)) return;
    if (user.intent === Intent.Harm) return super.attack(target, user);
    if (this.cooldownCheck > Date.now()) {
      const w = this.waitDescription();
      if (w) user.toChat(w);
      return;
    }
    if (target instanceof Human) {
      if (target.checkShields(this, 0, `${user.name}'s ${this.name}`, "melee")) return;
      if (target.checkBlock()) {
        target.visibleMessage(`<span class='danger'>${e(target.name)} blocks ${e(this.name)} and twists ${e(user.name)}'s arm behind ${pTheir(user)} back!</span>`, "<span class='userdanger'>You block the attack!</span>");
        (user as Living).stun?.(40);
        return;
      }
    }
    if (this.stunAnimation) user.doAttackAnimation(target, this);
    this.playSound(this.onStunSound, 75, true, -1);
    target.paralyze(this.stunTimeCarbon);
    this.additionalEffectsCarbon(target, user);
    log(LogCategory.Attack, `${user.ckey}/${user.name} stunned ${target.ckey ?? "npc"}/${target.name} with ${this.name}`);
    target.visibleMessage(`<span class ='danger'>${e(user.name)} knocks ${e(target.name)} down with ${e(this.name)}!</span>`, `<span class ='userdanger'>${e(user.name)} knocks you down with ${e(this.name)}!</span>`);
    this.cooldownCheck = Date.now() + this.cooldown * 100;
  }
}

export class TelescopicBaton extends ClassicBaton {
  override type = "/obj/item/melee/classic_baton/telescopic";
  /** suicide_act(): up the nose and extended, the brain goes and gibs come out */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    const H = user;
    const B = H instanceof Human ? H.contents.find((c) => c.isType("/obj/item/organ/brain") && (c as Organ).owner === H) : undefined;
    user.visibleMessage(`<span class='suicide'>${e(user.name)} stuffs ${e(this.name)} up ${pTheir(user)} nose and presses the 'extend' button! It looks like ${pTheyre(user)} trying to clear ${pTheir(user)} mind.</span>`);
    if (!this.on) this.attackSelf(user);
    else {
      this.playSound(this.onSound, 50, true);
      addFingerprint(this, user);
    }
    await new Promise<void>((r) => this.addTimer(r, 3));
    if (H.destroyed) return SuicideDamage.None;
    if (B && !B.destroyed) B.qdel();
    world.spawn("/obj/effect/gibspawner/generic", H.getTurf(), { sourceMob: H });
    return SuicideDamage.Brute;
  }
  /** attack_self(): extend or collapse */
  override attackSelf(user: Mob) {
    this.on = !this.on;
    if (this.on) {
      user.toChat("<span class ='warning'>You extend the baton.</span>");
      this.iconState = this.onIconState ?? this.iconState;
      this.itemState = this.onItemState;
      this.wClass = this.weightClassOn;
      this.force = this.forceOn;
    } else {
      user.toChat("<span class ='notice'>You collapse the baton.</span>");
      this.iconState = this.offIconState ?? this.iconState;
      this.itemState = null; // no sprite for concealment even when in hand
      this.wClass = 2;
      this.force = this.forceOff;
    }
    if (this.onSound) this.playSound(this.onSound, 50, true);
    this.changed();
    user.updateInhands();
  }
}

export class ContractorBaton extends TelescopicBaton {
  override type = "/obj/item/melee/classic_baton/telescopic/contractor_baton";
  override waitDescription() {
    return "<span class='danger'>The baton is still charging!</span>";
  }
  override additionalEffectsCarbon(target: Living) {
    target.jitteriness = Math.max(target.jitteriness, 20);
    target.stuttering += 20;
  }
}

/** The Stinger: every hit is a dose of toxin, and it swings fast */
export class BeeSword extends Item {
  override type = "/obj/item/melee/beesword";
  override afterAttack(target: Atom, user: Mob) {
    user.changeNextMove(2);
    if (target instanceof Carbon) (target as Carbon & { reagents?: { add(p: string, n: number): number } }).reagents?.add("/datum/reagent/toxin", 4);
  }
}

// The officer's sabre sheathes and unsheathes with a sound
world.events.on("storageInserted", (bag: Item, item: Item) => {
  if (item.isType("/obj/item/melee/sabre") && bag.isType("/obj/item/storage/belt/sabre")) bag.playSound("sound/items/sheath.ogg", 25, true);
});
world.events.on("storageRemoved", (bag: Item, item: Item) => {
  if (item.isType("/obj/item/melee/sabre") && bag.isType("/obj/item/storage/belt/sabre")) bag.playSound("sound/items/unsheath.ogg", 25, true);
});

registerType("/obj/item/melee/classic_baton", ClassicBaton);
registerType("/obj/item/melee/classic_baton/telescopic", TelescopicBaton);
registerType("/obj/item/melee/classic_baton/telescopic/contractor_baton", ContractorBaton);
registerType("/obj/item/melee/beesword", BeeSword);
