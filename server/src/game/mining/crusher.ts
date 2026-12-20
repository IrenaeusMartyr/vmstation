// The proto-kinetic crusher. Ported from modules/mining/equipment/kinetic_crusher.dm and the crusher mark, crusher
// damage tracking and blood-drunk status effects.
//
// A two-handed club. Wielded, a click at range fires a destabilising bolt that marks big creatures (and breaks rock);
// hitting a marked creature in melee detonates the mark for heavy damage, more from behind. Trophies taken from
// lavaland's monsters fit onto it for extra tricks, and creatures that took most of their beating from a crusher
// sometimes give up a trophy when they die
import { HierophantWall } from "./hierophant";
import { BulletAct } from "../../engine/atom";
import { TimerFlag } from "../../engine/datum";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { initial, resolvedVars, typeExists } from "../../engine/typetree";
import { dirTo } from "@vmstation/shared";
import { TwoHanded } from "../items/gear";
import { Projectile, fireProjectile } from "../combat/weapons";
import { HostileAnimal, SimpleAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Mineral } from "../turfs/turfs";
import { applyStatus, defineStatus, hasStatus, removeStatus, type StatusEffect } from "../status_effects";
import { Carbon } from "../mobs/human";
import { playSoundLocal } from "../../engine/sound";
import { log, LogCategory } from "../../log";
import { prob } from "../util";

const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

/** crusher_damage: how much of a mob's beating came from crushers (megafauna death() reads it for their crusher loot) */
type Tracked = Living & { crusherDamageTotal?: number };
const crusherDamage = { get: (l: Living) => (l as Tracked).crusherDamageTotal ?? 0 };
const addCrusherDamage = (l: Living, n: number) => {
  if (n > 0) (l as Tracked).crusherDamageTotal = ((l as Tracked).crusherDamageTotal ?? 0) + n;
};
const isLarge = (l: Living) => l.mobSize >= 3 || l.isType("/mob/living/simple_animal/hostile/asteroid") || l.isType("/mob/living/simple_animal/hostile/megafauna");

const DAMAGE_HEAL_ORDER = ["brute", "burn", "oxy"] as const;

defineStatus({
  id: "crusher_mark",
  duration: 30000, // Leave for thirty seconds and the mark fades
  statusType: "replace",
  apply(s, hammer) {
    if (!isLarge(s.owner)) return false;
    s.data.hammer = hammer;
  },
});
/** The blood-drunk hunter's eye: a second of stun immunity, and ten times the health (and the wounds), which leaves a
 *  tenth of what's done in that time */
const LOSSES = ["bruteLoss", "fireLoss", "toxLoss", "oxyLoss", "cloneLoss", "staminaLoss"] as const;
const lossesOf = (L: Living) => [L.getBruteLoss(), L.getFireLoss(), L.getToxLoss(), L.getOxyLoss(), L.getCloneLoss(), L.getStaminaLoss()];
function scaleHealth(L: Living, by: number) {
  L.maxHealth *= by;
  if (L instanceof Carbon) {
    for (const BP of L.bodyparts) {
      BP.maxDamage *= by;
      BP.bruteDam *= by;
      BP.burnDam *= by;
    }
  }
  for (const loss of LOSSES) L[loss] *= by;
  L.updateHealth();
}
/** Healing counts ten times over, so it's worth the same once the effect ends */
function bloodDrunkHealing(s: StatusEffect) {
  const o = s.owner;
  const last = s.data.losses as number[];
  if (o.health > (s.data.health as number)) {
    const healed = lossesOf(o).map((now, i) => Math.min(0, (now - last[i]) * 10));
    if (healed.some((n) => n)) {
      o.adjustBruteLoss(healed[0], false);
      o.adjustFireLoss(healed[1], false);
      o.adjustToxLoss(healed[2], false);
      o.adjustOxyLoss(healed[3], false);
      o.adjustCloneLoss(healed[4], false);
      o.adjustStaminaLoss(healed[5], false);
      o.updateHealth();
      playSoundLocal(o, o.getTurf(), "sound/effects/singlebeat.ogg", 40, true);
    }
    s.data.losses = lossesOf(o);
  }
  s.data.health = o.health;
}
defineStatus({
  id: "blooddrunk",
  duration: 1000,
  tickInterval: 0,
  statusType: "unique",
  alert: "blooddrunk",
  apply(s) {
    const o = s.owner;
    scaleHealth(o, 10);
    s.data.health = o.health;
    s.data.losses = lossesOf(o);
    log(LogCategory.Attack, `${o.userkey ?? "npc"}/${o.name} gained blood-drunk stun immunity`);
    o.addStunAbsorption("blooddrunk", Infinity, 4);
    o.traits.add(Trait.IgnoreDamageSlowdown);
    playSoundLocal(o, o.getTurf(), "sound/effects/singlebeat.ogg", 40, true);
  },
  tick: bloodDrunkHealing,
  remove(s) {
    const o = s.owner;
    bloodDrunkHealing(s);
    scaleHealth(o, 0.1);
    log(LogCategory.Attack, `${o.userkey ?? "npc"}/${o.name} lost blood-drunk stun immunity`);
    o.traits.delete(Trait.IgnoreDamageSlowdown);
    o.stunAbsorption.delete("blooddrunk");
  },
});

export class KineticCrusher extends TwoHanded {
  override type = "/obj/item/twohanded/kinetic_crusher";
  trophies: CrusherTrophy[] = [];
  charged = true;
  chargeTime = 1500;
  detonationDamage = 50;
  backstabBonus = 30;
  lightOn = false;
  brightnessOn = 5;
  override initialize() {
    super.initialize();
    this.trophies = [];
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    user.addAction({ id: `crusher_light_${this.id}`, name: "Toggle Light", icon: this.icon, state: this.iconState, use: (m) => this.toggleLight(m) });
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`crusher_light_${this.id}`);
  }
  toggleLight(user: Mob) {
    this.lightOn = !this.lightOn;
    user.playSound("sound/weapons/empty.ogg", 100, true);
    this.lightRange = this.lightOn ? this.brightnessOn : 0;
    this.updateIcon();
  }
  override buildOverlays() {
    const o = [];
    if (!this.charged) o.push({ icon: this.icon, state: `${this.iconState}_uncharged` });
    if (this.lightOn) o.push({ icon: this.icon, state: `${this.iconState}_lit` });
    return o;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>Mark a large creature with the destabilizing force, then hit them in melee to do <b>${this.forceWielded + this.detonationDamage}</b> damage.</span>`);
    out.push(`<span class='notice'>Does <b>${this.forceWielded + this.detonationDamage + this.backstabBonus}</b> damage if the target is backstabbed, instead of <b>${this.forceWielded + this.detonationDamage}</b>.</span>`);
    for (const t of this.trophies) out.push(`<span class='notice'>It has a ${e(t.name)} attached, which causes ${t.effectDesc()}.</span>`);
    return out;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("crowbar")) {
      if (!this.trophies.length) return user.toChat(`<span class='warning'>There are no trophies on ${e(this.name)}.</span>`), true;
      user.toChat(`<span class='notice'>You remove ${e(this.name)}'s trophies.</span>`);
      item.playSound("sound/items/crowbar.ogg", 50, true);
      for (const t of [...this.trophies]) t.removeFrom(this);
      return true;
    }
    if (item instanceof CrusherTrophy) {
      item.addTo(this, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attack(target: Mob, user: Mob) {
    if (!this.wielded) {
      user.toChat(`<span class='warning'>${e(this.name)} is too heavy to use with one hand. You fumble and drop everything.</span>`);
      for (const h of [...user.held]) if (h) user.dropItem?.(h);
      return;
    }
    if (user.playerOnHelpIntent) return;
    const before = target instanceof Living ? target.health : 0;
    super.attack(target, user);
    if (!(target instanceof Living)) return;
    for (const t of this.trophies) if (!target.destroyed) t.onMeleeHit(target, user);
    if (!target.destroyed) addCrusherDamage(target, before - target.health);
    // The original detonates in afterattack, which our melee chain skips once the hit has landed
    if (!target.destroyed) this.detonate(target, user);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!this.wielded) return;
    if (!proximity && this.charged) {
      // Mark a target, or mine a tile
      const from = user.loc;
      if (!from || from !== user.getTurf()) return;
      const d = fireProjectile("/obj/item/projectile/destabilizer", from as Turf, target, user);
      if (!(d instanceof Destabilizer)) return;
      d.hammerSynced = this;
      for (const t of this.trophies) t.onProjectileFire(d, user);
      user.playSound("sound/weapons/plasma_cutter.ogg", 100, true);
      this.charged = false;
      this.updateIcon();
      this.addTimer(() => this.recharge(), this.chargeTime);
      return;
    }
  }
  detonate(l: Living, user: Mob) {
    const mark = hasStatus(l, "crusher_mark");
    if (!mark || mark.data.hammer !== this || !removeStatus(l, "crusher_mark")) return;
    const before = l.health;
    for (const t of this.trophies) t.onMarkDetonation(l, user);
    if (l.destroyed) return;
    addCrusherDamage(l, before - l.health);
    world.spawn("/obj/effect/temp_visual/kinetic_blast", l.getTurf());
    const back = dirTo(user.x, user.y, l.x, l.y);
    const armor = Math.max(0, l.getArmor("chest", "bomb"));
    // A backstab: both facing the same way as the swing
    if ((user.dir & back) && (l.dir & back)) {
      addCrusherDamage(l, this.detonationDamage + this.backstabBonus);
      l.applyDamage(this.detonationDamage + this.backstabBonus, "brute", null, armor);
      user.playSound("sound/weapons/kenetic_accel.ogg", 100, true);
    } else {
      addCrusherDamage(l, this.detonationDamage);
      l.applyDamage(this.detonationDamage, "brute", null, armor);
    }
  }
  recharge() {
    if (this.charged) return;
    this.charged = true;
    this.updateIcon();
    this.playSound("sound/weapons/kenetic_reload.ogg", 60, true);
  }
  override qdel() {
    for (const t of this.trophies) t.qdel();
    super.qdel();
  }
}

/** The destabilising force: no damage of its own, it marks and breaks rock */
export class Destabilizer extends Projectile {
  override type = "/obj/item/projectile/destabilizer";
  hammerSynced: KineticCrusher | null = null;
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (target instanceof Living) {
      const had = !!hasStatus(target, "crusher_mark");
      const mark = applyStatus(target, "crusher_mark", this.hammerSynced);
      for (const t of this.hammerSynced?.trophies ?? []) t.onMarkApplication(target, mark, had);
    }
    const t = target.getTurf();
    if (t instanceof Mineral) {
      world.spawn("/obj/effect/temp_visual/kinetic_blast", t);
      t.getsDrilled((this.firer instanceof Mob ? this.firer : null));
    }
    return super.onHit(target, blocked);
  }
}

// ---- trophies ----
export class CrusherTrophy extends Item {
  override type = "/obj/item/crusher_trophy";
  bonusValue = 10;
  deniedType: string | null = "/obj/item/crusher_trophy";
  override initialize() {
    super.initialize();
    this.deniedType = pathOf(resolvedVars(this.type).deniedType) ?? this.deniedType;
  }
  effectDesc() {
    return "errors";
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>Causes ${this.effectDesc()} when attached to a kinetic crusher.</span>`);
    return out;
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof KineticCrusher) {
      this.addTo(item, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  addTo(h: KineticCrusher, user: Mob): boolean {
    for (const t of h.trophies) {
      if ((this.deniedType && t.isType(this.deniedType)) || (t.deniedType && this.isType(t.deniedType))) {
        user.toChat(`<span class='warning'>You can't seem to attach ${e(this.name)} to ${e(h.name)}. Maybe remove a few trophies?</span>`);
        return false;
      }
    }
    if (user.isHolding(this)) {
      if (!user.transferItemTo(this, h)) return false;
    } else this.forceMove(h);
    h.trophies.push(this);
    user.toChat(`<span class='notice'>You attach ${e(this.name)} to ${e(h.name)}.</span>`);
    this.attached(h);
    return true;
  }
  attached(_h: KineticCrusher) {}
  removeFrom(h: KineticCrusher) {
    this.forceMove(h.getTurf());
    h.trophies = h.trophies.filter((t) => t !== this);
    this.detached(h);
  }
  detached(_h: KineticCrusher) {}
  onMeleeHit(_target: Living, _user: Mob) {}
  onProjectileFire(_marker: Destabilizer, _user: Mob) {}
  onMarkApplication(_target: Living, _mark: unknown, _hadMark: boolean) {}
  onMarkDetonation(_target: Living, _user: Mob) {}
}

/** Goliath tentacle: detonations hit harder the more hurt you are */
export class GoliathTentacleTrophy extends CrusherTrophy {
  override type = "/obj/item/crusher_trophy/goliath_tentacle";
  missingHealthRatio = 0.1;
  missingHealthDesc = 10;
  override effectDesc() {
    return `mark detonation to do <b>${this.bonusValue}</b> more damage for every <b>${this.missingHealthDesc}</b> health you are missing`;
  }
  override onMarkDetonation(target: Living, user: Mob) {
    if (!(user instanceof Living)) return;
    const missing = (user.maxHealth - user.health) * this.missingHealthRatio * this.bonusValue;
    if (missing > 0) target.adjustBruteLoss(missing);
  }
}
/** Watcher wing: detonations hold off ranged attacks for a moment */
export class WatcherWingTrophy extends CrusherTrophy {
  override type = "/obj/item/crusher_trophy/watcher_wing";
  override effectDesc() {
    return `mark detonation to prevent certain creatures from using certain attacks for <b>${this.bonusValue * 0.1}</b> second${this.bonusValue === 10 ? "" : "s"}`;
  }
  override onMarkDetonation(target: Living) {
    if (!(target instanceof HostileAnimal) || !target.ranged) return;
    if (target.rangedCooldown >= world.time) target.rangedCooldown += this.bonusValue;
    else target.rangedCooldown = world.time + this.bonusValue;
  }
}
/** Legion skull: a faster recharge */
export class LegionSkullTrophy extends CrusherTrophy {
  override type = "/obj/item/crusher_trophy/legion_skull";
  override effectDesc() {
    return `a kinetic crusher to recharge <b>${this.bonusValue * 0.1}</b> second${this.bonusValue === 10 ? "" : "s"} faster`;
  }
  override attached(h: KineticCrusher) {
    h.chargeTime -= this.bonusValue;
  }
  override detached(h: KineticCrusher) {
    h.chargeTime += this.bonusValue;
  }
}
/** The blood-drunk hunter's eye */
export class MinerEyeTrophy extends CrusherTrophy {
  override type = "/obj/item/crusher_trophy/miner_eye";
  override effectDesc() {
    return "mark detonation to grant stun immunity and <b>90%</b> damage reduction for <b>1</b> second";
  }
  override onMarkDetonation(_target: Living, user: Mob) {
    if (user instanceof Living) applyStatus(user, "blooddrunk");
  }
}
/** Ash drake tail spike: a fiery shove for everything around you */
export class TailSpikeTrophy extends CrusherTrophy {
  override type = "/obj/item/crusher_trophy/tail_spike";
  override effectDesc() {
    return `mark detonation to do <b>${this.bonusValue}</b> damage to nearby creatures and push them back`;
  }
  override onMarkDetonation(_target: Living, user: Mob) {
    for (const l of world.mobsInView(user, 2)) {
      if (!(l instanceof Living) || l === user || l.stat === Stat.Dead) continue;
      l.playSound("sound/magic/fireball.ogg", 20, true);
      world.spawn("/obj/effect/temp_visual/fire", l.getTurf());
      // Pushed after the other trophies are done: no free backstabs
      this.addTimer(() => {
        if (l.destroyed || user.destroyed) return;
        if (!l.anchored || l.isType("/mob/living/simple_animal/hostile/megafauna")) l.step(dirTo(user.x, user.y, l.x, l.y));
      }, 100);
      l.adjustFireLoss(this.bonusValue);
    }
  }
}
/** Bubblegum's claws: harder hits that heal you */
export class DemonClawsTrophy extends CrusherTrophy {
  override type = "/obj/item/crusher_trophy/demon_claws";
  override effectDesc() {
    return `melee hits to do <b>${this.bonusValue * 0.2}</b> more damage and heal you for <b>${this.bonusValue * 0.1}</b>, with <b>5X</b> effect on mark detonation`;
  }
  override attached(h: KineticCrusher) {
    h.force += this.bonusValue * 0.2;
    h.forceUnwielded += this.bonusValue * 0.2;
    h.forceWielded += this.bonusValue * 0.2;
    h.detonationDamage += this.bonusValue * 0.8;
  }
  override detached(h: KineticCrusher) {
    h.force -= this.bonusValue * 0.2;
    h.forceUnwielded -= this.bonusValue * 0.2;
    h.forceWielded -= this.bonusValue * 0.2;
    h.detonationDamage -= this.bonusValue * 0.8;
  }
  override onMeleeHit(_target: Living, user: Mob) {
    if (user instanceof Living) user.healOrderedDamage(this.bonusValue * 0.1, DAMAGE_HEAL_ORDER);
  }
  override onMarkDetonation(_target: Living, user: Mob) {
    if (user instanceof Living) user.healOrderedDamage(this.bonusValue * 0.4, DAMAGE_HEAL_ORDER);
  }
}
/** The colossus's blaster tubes: a detonation primes the next bolt to hurt (the magmawing does the same, faster) */
export class BlasterTubesTrophy extends CrusherTrophy {
  override type = "/obj/item/crusher_trophy/blaster_tubes";
  deadlyShot = false;
  override effectDesc() {
    return this.isType("/obj/item/crusher_trophy/blaster_tubes/magma_wing") ? `mark detonation to make the next destabilizer shot deal <b>${this.bonusValue}</b> damage` : `mark detonation to make the next destabilizer shot deal <b>${this.bonusValue}</b> damage but move slower`;
  }
  override onProjectileFire(marker: Destabilizer) {
    if (!this.deadlyShot) return;
    const magma = this.isType("/obj/item/crusher_trophy/blaster_tubes/magma_wing");
    marker.name = `${magma ? "heated" : "deadly"} ${marker.name}`;
    marker.iconState = magma ? "lava" : "chronobolt";
    marker.damage = this.bonusValue;
    marker.nodamage = false;
    if (!magma) marker.speed = 200;
    this.deadlyShot = false;
  }
  override onMarkDetonation() {
    this.deadlyShot = true;
    this.addTimer(() => (this.deadlyShot = false), 30000, TimerFlag.Unique | TimerFlag.Override, "resetDeadlyShot");
  }
}
/** The Hierophant's talisman: a wall only you can walk through */
export class VortexTalismanTrophy extends CrusherTrophy {
  override type = "/obj/item/crusher_trophy/vortex_talisman";
  override effectDesc() {
    return "mark detonation to create a barrier you can pass";
  }
  override onMarkDetonation(_target: Living, user: Mob) {
    const t = user.getTurf();
    if (!t) return;
    const turnDir = (d: number, cw: boolean) => (cw ? { 1: 4, 4: 2, 2: 8, 8: 1 } : { 1: 8, 8: 2, 2: 4, 4: 1 })[d as 1 | 2 | 4 | 8] ?? d;
    for (const spot of [t, t.getStep(turnDir(user.dir, true)), t.getStep(turnDir(user.dir, false))]) {
      if (!spot) continue;
      const w = world.spawn<CrusherWall>("/obj/effect/temp_visual/hierophant/wall/crusher", spot);
      w.caster = user;
    }
  }
}
export class CrusherWall extends HierophantWall {
  override type = "/obj/effect/temp_visual/hierophant/wall/crusher";
}

// Trophies off creatures a crusher did most of the work on
world.events.on("mobDeath", (m: Atom) => {
  if (!(m instanceof SimpleAnimal)) return;
  const dealt = crusherDamage.get(m) ?? 0;
  if (!dealt) return;
  // Megafauna swap their whole drop for their crusher loot (Megafauna.death)
  if (m.isType("/mob/living/simple_animal/hostile/megafauna")) return;
  const loot = pathOf(initial(m.type, "crusherLoot"));
  const mod = Number(initial(m.type, "crusherDropMod") ?? 25);
  if (!loot || !typeExists(loot) || !prob((dealt / m.maxHealth) * mod)) return;
  // You get it when you butcher the body
  m.butcherResults = { ...(m.butcherResults ?? {}), [loot]: 1 };
});

registerType("/obj/item/twohanded/kinetic_crusher", KineticCrusher);
registerType("/obj/item/projectile/destabilizer", Destabilizer);
registerType("/obj/item/crusher_trophy", CrusherTrophy);
registerType("/obj/item/crusher_trophy/goliath_tentacle", GoliathTentacleTrophy);
registerType("/obj/item/crusher_trophy/watcher_wing", WatcherWingTrophy);
registerType("/obj/item/crusher_trophy/legion_skull", LegionSkullTrophy);
registerType("/obj/item/crusher_trophy/miner_eye", MinerEyeTrophy);
registerType("/obj/item/crusher_trophy/tail_spike", TailSpikeTrophy);
registerType("/obj/item/crusher_trophy/demon_claws", DemonClawsTrophy);
registerType("/obj/item/crusher_trophy/blaster_tubes", BlasterTubesTrophy);
registerType("/obj/item/crusher_trophy/vortex_talisman", VortexTalismanTrophy);
registerType("/obj/effect/temp_visual/hierophant/wall/crusher", CrusherWall);
