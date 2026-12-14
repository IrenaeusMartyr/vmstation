// The wizard's heavier artefacts. Ported from game/objects/items/singularityhammer.dm (Mjolnir and the
// singularity hammer), the shielded hardsuits in modules/clothing/spacesuits/hardsuit.dm, and the battlemage
// armour and its charges in modules/clothing/suits/wiz_robe.dm.
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Movable, type ThrownThing } from "../../engine/movable";
import { TwoHanded } from "../items/gear";
import { Hardsuit } from "../items/clothing_toggles";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { doSparks } from "../effects/effects";
import { Clothing } from "../items/items";
import { livingSay } from "../speech";

const e = escapeHtml;
const stepToward = (a: Movable, to: Atom) => {
  const dx = Math.sign(to.x - a.x);
  const dy = Math.sign(to.y - a.y);
  const dir = (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0);
  if (dir) a.step(dir);
};

/** Mjolnir: wielded blows (and throws) shock their target and send them flying */
export class Mjolnir extends TwoHanded {
  override type = "/obj/item/twohanded/mjollnir";
  override forceUnwielded = 5;
  override forceWielded = 25;
  shock(target: Living) {
    target.stun(60);
    const t = target.getTurf();
    if (t) for (let i = 0; i < 5; i++) world.spawn("/obj/effect/particle_effect/sparks/electricity", t);
    target.visibleMessage(`<span class='danger'>${e(target.name)} was shocked by ${e(this.name)}!</span>`, "<span class='userdanger'>You feel a powerful shock course through your body sending you flying!</span>", "<span class='italics'>You hear a heavy electrical crack!</span>", target);
    // Flung to the edge of the map, directly away from the hammer
    const dx = Math.sign(target.x - this.x) || 1;
    const dy = Math.sign(target.y - this.y);
    const lvl = world.level(target.z);
    const ex = dx > 0 ? (lvl?.width ?? 255) - 1 : dx < 0 ? 1 : target.x;
    const ey = dy > 0 ? (lvl?.height ?? 255) - 1 : dy < 0 ? 1 : target.y;
    const edge = world.turfAt(ex, ey, target.z);
    if (edge) target.throwAt(edge, 200, 4, this);
  }
  override attack(target: Mob, user: Mob) {
    super.attack(target, user);
    if (this.wielded && target instanceof Living) {
      this.playSound("sparks", 50, true);
      this.shock(target);
    }
  }
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    const caught = super.throwImpact(hit, TT);
    if (hit instanceof Living) this.shock(hit);
    return caught;
  }
  override updateIconState() {
    this.iconState = `mjollnir${this.wielded ? 1 : 0}`;
  }
}

/** The singularity hammer: a charged, wielded blow pulls everything nearby to the point of impact */
export class SingularityHammer extends TwoHanded {
  override type = "/obj/item/twohanded/singularityhammer";
  override forceUnwielded = 5;
  override forceWielded = 20;
  charged = 5;
  override initialize() {
    super.initialize();
    this.recharge();
  }
  recharge() {
    if (this.destroyed) return;
    if (this.charged < 5) this.charged++;
    this.addTimer(() => this.recharge(), 20);
  }
  vortex(pull: Atom, wielder: Mob) {
    const t = pull.getTurf();
    if (!t) return;
    for (const n of world.turfsInRange(t, 5)) {
      for (const a of [...n.contents]) {
        if (!(a instanceof Movable) || a === wielder) continue;
        if (a instanceof Human) {
          const boots = a.slots.shoes as (Item & { magpulse?: boolean }) | null;
          if (boots?.isType("/obj/item/clothing/shoes/magboots") && boots.magpulse) continue;
          a.paralyze(20);
        } else if (a.anchored) continue;
        for (let i = 0; i < 3; i++) stepToward(a, t);
      }
    }
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !this.wielded || this.charged < 5) return;
    this.charged = 0;
    if (target instanceof Living) target.applyDamage(20, "brute", user.zoneSelected);
    user.playSound("sound/weapons/marauder.ogg", 50, true);
    this.vortex(target, user);
  }
  override updateIconState() {
    this.iconState = `mjollnir${this.wielded ? 1 : 0}`;
  }
}

/** Shielded hardsuits: a few charges of shielding that block any hit, recharging when left alone */
export class ShieldedHardsuit extends Hardsuit {
  override type = "/obj/item/clothing/suit/space/hardsuit/shielded";
  currentCharges = 3;
  maxCharges = 3;
  /** Deciseconds after a hit before recharging starts */
  rechargeDelay = 200;
  rechargeRate = 1;
  rechargeAt = 0;
  shieldState = "shield-old";
  shieldOn = "shield-old";
  private charging = false;
  override initialize() {
    super.initialize();
    // The blood-red syndicate suit fits its jetpack in Initialize() rather than through the var
    if (this.isType("/obj/item/clothing/suit/space/hardsuit/shielded/syndi") && !this.suitJetpack) this.suitJetpack = world.spawn("/obj/item/tank/jetpack/suit", this) as ShieldedHardsuit["suitJetpack"];
  }
  /** hit_reaction(): each charge turns one attack aside in a shower of sparks, and recharging waits for a quiet spell */
  override hitReaction(owner: Mob, _hitby: Atom, text: string): boolean {
    this.rechargeAt = world.time + this.rechargeDelay;
    if (this.currentCharges <= 0) return false;
    doSparks(2, true, owner);
    owner.visibleMessage(`<span class='danger'>${e(owner.name)}'s shields deflect ${text} in a shower of sparks!</span>`);
    this.currentCharges--;
    if (this.rechargeRate && !this.charging) this.startRecharging();
    if (this.currentCharges <= 0) {
      owner.visibleMessage(`${e(owner.name)}'s shield overloads!`);
      this.shieldState = "broken";
      owner.updateIcon();
    }
    return true;
  }
  startRecharging() {
    this.charging = true;
    const tick = () => {
      if (this.destroyed) return;
      if (world.time > this.rechargeAt && this.currentCharges < this.maxCharges) {
        this.currentCharges = Math.min(this.maxCharges, this.currentCharges + this.rechargeRate);
        this.playSound("sound/magic/charge.ogg", 50, true);
        this.shieldState = this.shieldOn;
        if (this.loc instanceof Human) this.loc.updateIcon();
        if (this.currentCharges >= this.maxCharges) {
          this.playSound("sound/machines/ding.ogg", 50, true);
          this.charging = false;
          return;
        }
      }
      this.addTimer(tick, 10);
    };
    this.addTimer(tick, 10);
  }
  override wornOverlays(): Overlay[] {
    return [{ icon: "icons/effects/effects.dmi", state: this.shieldState, layer: 4.01 }];
  }
}
/** The battlemage armour never recharges; it starts with fifteen charges, and runes add more */
export class BattlemageArmour extends ShieldedHardsuit {
  override type = "/obj/item/clothing/suit/space/hardsuit/shielded/wizard";
  override rechargeRate = 0;
  override currentCharges = 15;
  override maxCharges = 15;
  override shieldState = "shield-red";
  override shieldOn = "shield-red";
}
export class BattlemageCharge extends Item {
  override type = "/obj/item/wizard_armour_charge";
  override afterAttack(target: Atom, user: Mob) {
    if (!(target instanceof BattlemageArmour)) return user.toChat("<span class='warning'>The rune can only be used on battlemage armour!</span>");
    target.currentCharges += 8;
    target.maxCharges = Math.max(target.maxCharges, target.currentCharges);
    target.shieldState = target.shieldOn;
    user.toChat(`<span class='notice'>You charge ${e(target.name)}. It can now absorb ${target.currentCharges} hits.</span>`);
    this.qdel();
  }
}

registerType("/obj/item/twohanded/mjollnir", Mjolnir);
registerType("/obj/item/twohanded/singularityhammer", SingularityHammer);
registerType("/obj/item/clothing/suit/space/hardsuit/shielded", ShieldedHardsuit);
registerType("/obj/item/clothing/suit/space/hardsuit/shielded/wizard", BattlemageArmour);
registerType("/obj/item/wizard_armour_charge", BattlemageCharge);
/** The papier-mache robe calls up a stick minion from its action button or verb, then needs three seconds to recharge */
export class PaperRobe extends Clothing {
  override type = "/obj/item/clothing/suit/wizrobe/paper";
  robeCharge = true;
  private actionId() {
    return `stickmen_${this.id}`;
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "in_backpack" && slot !== "legcuffed") user.addAction({ id: this.actionId(), name: "Summon Stick Minions", icon: "icons/mob/actions/actions_minor_antag", state: "art_summon", use: (m) => this.stickmen(m) });
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(this.actionId());
  }
  override contextVerbs(user: Mob) {
    const v = super.contextVerbs(user);
    if (user.holds(this)) v.push({ name: "stickmen", label: "Summon Stick Minions" });
    return v;
  }
  override runContextVerb(user: Mob, name: string) {
    if (name === "stickmen" && user.holds(this)) return this.stickmen(user);
    return super.runContextVerb(user, name);
  }
  /** stickmen() */
  stickmen(usr: Mob) {
    if (!(usr instanceof Living)) return;
    if (!this.robeCharge) {
      usr.toChat(`<span class='warning'>The robe's internal magic supply is still recharging!</span>`);
      return;
    }
    livingSay(usr, "Rise, my creation! Off your page into this realm!", { forced: "stickman summoning" });
    this.getTurf()?.playSound("sound/magic/summon_magic.ogg", 50, true, 1);
    const M = world.spawn<Living>("/mob/living/simple_animal/hostile/stickman", usr.getTurf());
    // The minion shares the summoner's faction list itself
    M.faction = usr.faction;
    this.robeCharge = false;
    this.addTimer(() => {
      this.robeCharge = true;
      usr.toChat(`<span class='notice'>The robe hums, its internal magic supply restored.</span>`);
    }, 30);
  }
}
registerType("/obj/item/clothing/suit/wizrobe/paper", PaperRobe);
