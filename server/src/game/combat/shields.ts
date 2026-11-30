// Shields. Ported from game/objects/items/shields.dm: riot shields block more thrown things, let beams through
// (they're glass), take a beating and finally shatter, and can be patched with titanium or banged with a baton;
// the flash shield flashes anyone who looks at it while you block; the energy shield blocks nothing but reflects energy
// bolts while it's on; the telescopic shield only blocks once it's extended
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Stack } from "../items/items";
import { prob } from "../util";

const e = escapeHtml;
const BEAM_FLAGS = ["laser", "energy"];

export class Shield extends Item {
  override type = "/obj/item/shield";
  /** Beams (laser projectiles) pass straight through */
  transparent = false;
  cooldown = 0;
  blockReaction(_owner: Living, by: Atom, kind: string): number | false {
    if (this.transparent && kind === "projectile" && BEAM_FLAGS.includes((by as Atom & { flag?: string }).flag ?? "")) return false;
    return kind === "thrown" ? 30 : 0;
  }
  onShieldBlock(owner: Living, by: Atom, damage: number): boolean {
    if (!this.isType("/obj/item/shield/riot")) return true;
    if (this.objIntegrity <= damage) {
      owner.getTurf()?.visibleMessage?.(`<span class='warning'>${e(by.name)} destroys ${e(this.name)}!</span>`);
      this.shatter(owner);
      this.qdel();
      return false;
    }
    this.objIntegrity -= damage;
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
      if (this.cooldown < world.time - 25) {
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
  override initialize() {
    super.initialize();
    this.iconState = "eshield0";
  }
  override blockReaction(): false {
    return false;
  }
  override attackSelf(user: Mob) {
    if (user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.toChat(`<span class='warning'>You beat yourself in the head with ${e(this.name)}.</span>`);
      user.adjustBruteLoss(5);
    }
    this.active = !this.active;
    const base = String((resolvedVars(this.type) as { baseIconState?: string }).baseIconState ?? "eshield");
    this.iconState = `${base}${this.active ? 1 : 0}`;
    const v = resolvedVars(this.type) as { force?: number; throwforce?: number };
    this.force = this.active ? this.onForce : Number(v.force ?? 3);
    this.throwforce = this.active ? this.onThrowforce : Number(v.throwforce ?? 3);
    this.wClass = this.active ? 4 : 1;
    user.playSound(this.active ? "sound/weapons/saberon.ogg" : "sound/weapons/saberoff.ogg", 35, true);
    user.toChat(`<span class='notice'>${e(this.name)} ${this.active ? "is now active" : "can now be concealed"}.</span>`);
    (user as Human).updateInhands?.();
  }
}
/** IsReflect(): energy bolts at someone holding a lit energy shield come straight back */
world.events.on("mobProjectileHit", (target: Living, p: Atom & { flag?: string }, out: { deflect: boolean }) => {
  if (!(target instanceof Living) || !BEAM_FLAGS.includes(p.flag ?? "")) return;
  if (target.held.some((i) => i instanceof EnergyShield && i.active)) out.deflect = true;
});

/** The telescopic shield: collapsed it's just a stick */
export class TeleShield extends Shield {
  override type = "/obj/item/shield/riot/tele";
  active = false;
  override blockReaction(owner: Living, by: Atom, kind: string) {
    return this.active ? super.blockReaction(owner, by, kind) : false;
  }
  override attackSelf(user: Mob) {
    this.active = !this.active;
    this.iconState = `teleriot${this.active ? 1 : 0}`;
    this.playSound("sound/weapons/batonextend.ogg", 50, true);
    this.force = this.active ? 8 : 3;
    this.throwforce = this.active ? 5 : 3;
    this.wClass = this.active ? 4 : 3;
    user.toChat(`<span class='notice'>${this.active ? `You extend ${e(this.name)}.` : `${e(this.name)} can now be concealed.`}</span>`);
    (user as Human).updateInhands?.();
  }
}

/** The flash shield: a flash set into the front. Blocking a blow flashes the attacker */
export class FlashShield extends Shield {
  override type = "/obj/item/shield/riot/flash";
  flash: Item | null = null;
  override initialize() {
    super.initialize();
    this.flash = world.spawn("/obj/item/assembly/flash/handheld", this);
  }
  override onShieldBlock(owner: Living, by: Atom, damage: number) {
    const ok = super.onShieldBlock(owner, by, damage);
    if (ok && this.flash && !this.flash.destroyed && by instanceof Living) (this.flash as Item & { flashCarbon?(m: Living, user: Mob | null, power: number, targeted: boolean): void }).flashCarbon?.(by, owner, 5, true);
    return ok;
  }
  override attackSelf(user: Mob) {
    this.flash?.attackSelf(user);
  }
}

registerType("/obj/item/shield", Shield);
registerType("/obj/item/shield/energy", EnergyShield);
registerType("/obj/item/shield/riot/tele", TeleShield);
registerType("/obj/item/shield/riot/flash", FlashShield);
