// Shields. Ported from game/objects/items/shields.dm: shields block more thrown things and every leap, riot shields let
// anything that passes glass through, take a beating and finally shatter, and can be patched with titanium or banged
// with a baton; the strobe shield goes off whenever it blocks and takes handheld flashes as bulbs; the energy shield
// blocks nothing but reflects energy bolts while it's on; the telescopic shield only blocks once it's extended
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item, SLOT_BACK, type AttackType } from "../../engine/item";
import { PASSGLASS, type Movable } from "../../engine/movable";
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Stack } from "../items/items";
import { Flash } from "../items/flash";
import { addFingerprint } from "../forensics";
import { prob } from "../util";

const e = escapeHtml;

export class Shield extends Item {
  override type = "/obj/item/shield";
  /** transparent: anything that passes glass (beams) goes straight through */
  transparent = false;
  cooldown = 0;
  /** hit_reaction(): thirty more against thrown things, and every leap is stopped */
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    if (this.transparent && ((hitby as Movable).passFlags & PASSGLASS)) return false;
    if (attackType === "thrown") finalBlockChance += 30;
    if (attackType === "leap") finalBlockChance = 100;
    return super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType);
  }
  /** on_shield_block(): a riot shield takes the blow, and shatters under one it can't */
  onShieldBlock(owner: Living, by: Atom, _text: string, damage: number, _kind: AttackType): boolean {
    if (!this.isType("/obj/item/shield/riot")) return true;
    if (this.objIntegrity <= damage) {
      owner.getTurf()?.visibleMessage(`<span class='warning'>${e(by.name)} destroys ${e(this.name)}!</span>`);
      this.shatter(owner);
      this.qdel();
      return false;
    }
    this.takeDamage(damage, "brute", null);
    return true;
  }
  shatter(owner: Living) {
    // Roman shields splinter, bucklers break into planks; the rest is glass
    if (this.isType("/obj/item/shield/riot/roman")) owner.playSound("sound/effects/grillehit.ogg", 100);
    else if (this.isType("/obj/item/shield/riot/buckler")) {
      owner.playSound("sound/effects/bang.ogg", 50);
      world.spawn("/obj/item/stack/sheet/mineral/wood", owner.getTurf());
    } else {
      owner.playSound("sound/effects/glassbr3.ogg", 100);
      world.spawn("/obj/item/shard", owner.getTurf());
    }
  }
  override attackBy(item: Item, user: Mob) {
    if (!this.isType("/obj/item/shield/riot")) return super.attackBy(item, user);
    if (item.isType("/obj/item/melee/baton")) {
      if (this.cooldown < world.time - 2500) {
        user.visibleMessage(`<span class='warning'>${e(user.name)} bashes ${e(this.name)} with ${e(item.name)}!</span>`);
        user.playSound("sound/effects/shieldbash.ogg", 50, true);
        this.cooldown = world.time;
      }
      return true;
    }
    if (item.isType("/obj/item/stack/sheet/mineral/titanium") && item instanceof Stack) {
      if (this.objIntegrity >= this.maxIntegrity) return user.toChat(`<span class='notice'>${e(this.name)} is already in perfect condition.</span>`), true;
      item.use(1);
      this.objIntegrity = this.maxIntegrity;
      user.toChat(`<span class='notice'>You repair ${e(this.name)} with ${e(item.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (!this.isType("/obj/item/shield/riot")) return out;
    const pct = Math.round((this.objIntegrity / this.maxIntegrity) * 100);
    if (pct < 25) out.push("<span class='warning'>It's falling apart!</span>");
    else if (pct < 50) out.push("<span class='info'>It appears heavily damaged.</span>");
    else if (pct < 100) out.push("<span class='info'>It looks slightly damaged.</span>");
    return out;
  }
}

/** The energy shield: no blocking, but it bounces energy bolts while it's lit */
export class EnergyShield extends Shield {
  override type = "/obj/item/shield/energy";
  active = false;
  onForce = 10;
  onThrowforce = 8;
  onThrowSpeed = 2;
  clumsyCheck = true;
  override initialize() {
    super.initialize();
    this.iconState = "eshield0";
  }
  override hitReaction(): boolean {
    return false;
  }
  override isReflect(): boolean {
    return this.active;
  }
  override attackSelf(user: Mob) {
    if (this.clumsyCheck && user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.toChat(`<span class='warning'>You beat yourself in the head with ${e(this.name)}.</span>`);
      user.adjustBruteLoss(5);
    }
    this.active = !this.active;
    const base = String((resolvedVars(this.type) as { baseIconState?: string }).baseIconState ?? "eshield");
    this.iconState = `${base}${this.active ? 1 : 0}`;
    const v = resolvedVars(this.type) as { force?: number; throwforce?: number; throwSpeed?: number };
    this.force = this.active ? this.onForce : Number(v.force ?? 3);
    this.throwforce = this.active ? this.onThrowforce : Number(v.throwforce ?? 3);
    this.throwSpeed = this.active ? this.onThrowSpeed : Number(v.throwSpeed ?? 3);
    this.wClass = this.active ? 4 : 1;
    user.playSound(this.active ? "sound/weapons/saberon.ogg" : "sound/weapons/saberoff.ogg", 35, true);
    user.toChat(`<span class='notice'>${e(this.name)} ${this.active ? "is now active" : "can now be concealed"}.</span>`);
    addFingerprint(this, user);
    (user as Human).updateInhands?.();
  }
}

/** The telescopic shield: collapsed it's just a stick */
export class TeleShield extends Shield {
  override type = "/obj/item/shield/riot/tele";
  active = false;
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    return this.active ? super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType) : false;
  }
  override attackSelf(user: Mob) {
    this.active = !this.active;
    this.iconState = `teleriot${this.active ? 1 : 0}`;
    this.playSound("sound/weapons/batonextend.ogg", 50, true);
    this.force = this.active ? 8 : 3;
    this.throwforce = this.active ? 5 : 3;
    this.throwSpeed = this.active ? 2 : 3;
    this.wClass = this.active ? 4 : 3;
    this.slotFlags = this.active ? SLOT_BACK : 0;
    user.toChat(`<span class='notice'>${this.active ? `You extend ${e(this.name)}.` : `${e(this.name)} can now be concealed.`}</span>`);
    addFingerprint(this, user);
    (user as Human).updateInhands?.();
  }
}

/** /obj/item/shield/riot/flash: the strobe shield, a handheld flash for a bulb that goes off whenever it blocks */
export class FlashShield extends Shield {
  override type = "/obj/item/shield/riot/flash";
  embeddedFlash: Flash | null = null;
  override initialize() {
    super.initialize();
    this.embeddedFlash = world.spawn<Flash>("/obj/item/assembly/flash/handheld", this);
  }
  override attack(target: Mob, user: Mob) {
    const out = this.embeddedFlash?.attack(target, user);
    this.updateIcon();
    return out;
  }
  override attackSelf(user: Mob) {
    this.embeddedFlash?.attackSelf(user);
    this.updateIcon();
  }
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    const blocked = super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType);
    if (blocked && this.embeddedFlash && !this.embeddedFlash.burntOut) {
      this.embeddedFlash.activate();
      this.updateIcon();
    }
    return blocked;
  }
  /** A fresh handheld flash replaces the bulb */
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Flash && item.isType("/obj/item/assembly/flash/handheld")) {
      if (item.burntOut) {
        user.toChat("No sense replacing it with a broken bulb.");
        return true;
      }
      user.toChat("You begin to replace the bulb.");
      void (async () => {
        if (!(await user.doAfter(2000, user))) return;
        if (item.burntOut || item.destroyed) return;
        this.playSound("sound/items/deconstruct.ogg", 50, true);
        this.embeddedFlash?.qdel();
        this.embeddedFlash = item;
        item.forceMove(this);
        this.updateIcon();
      })();
      return true;
    }
    return super.attackBy(item, user);
  }
  override empAct(severity: number) {
    super.empAct(severity);
    this.embeddedFlash?.empAct(severity);
    this.updateIcon();
  }
  override updateIconState() {
    const lit = !!this.embeddedFlash && !this.embeddedFlash.burntOut;
    this.iconState = lit ? "flashshield" : "riot";
    this.itemState = lit ? "flashshield" : "riot";
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.embeddedFlash?.burntOut) out.push("<span class='info'>The mounted bulb has burnt out. You can try replacing it with a new one.</span>");
    return out;
  }
}

registerType("/obj/item/shield", Shield);
registerType("/obj/item/shield/energy", EnergyShield);
registerType("/obj/item/shield/riot/tele", TeleShield);
registerType("/obj/item/shield/riot/flash", FlashShield);
