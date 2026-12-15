// RPG loot. Ported from datums/components/fantasy/*.dm, the components its affixes put on an item (igniter.dm,
// lifesteal.dm, knockback.dm, shrapnel.dm, summoning.dm, bane.dm and tactical.dm in datums/components) and the
// fortification scroll in modules/events/wizard/rpgloot.dm.
import { dirTo } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Intent, Stat, type Mob } from "../../engine/mob";
import { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import { ARMOR_RATINGS } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { subtypesOf, initial } from "../../engine/typetree";
import { Gun, type Projectile } from "../combat/weapons";
import { Human } from "../mobs/human";
import { Living, type DamageKind } from "../mobs/living";
import { HostileAnimal } from "../mobs/simple";
import { angle2dir } from "../power/solar";
import { addSqueak, removeSqueak } from "../components/squeak";
import { addImageForAll, removeImageForAll, type ViewerImage } from "../hallucination";
import { getEdgeTargetTurf, pick, pickWeight, prob } from "../util";

const e = escapeHtml;
const AFFIX_GOOD = 1;
const AFFIX_EVIL = 2;
const AFFIX_PREFIX = 1;
const AFFIX_SUFFIX = 2;
const ABOVE_MOB_LAYER = 4.1;

/** What an affix put on the item (appliedComponents), undone with it */
interface Power {
  /** COMSIG_ITEM_AFTERATTACK */
  afterAttack?(item: Item, target: Atom, user: Mob, proximity: boolean): void;
  /** COMSIG_PROJECTILE_ON_HIT, when the item's a gun */
  projectileHit?(firer: Movable | null, target: Atom, angle: number): void;
  /** COMSIG_ITEM_EQUIPPED and COMSIG_ITEM_DROPPED */
  equipped?(user: Mob): void;
  dropped?(user: Mob): void;
  remove?(): void;
}
/** Most of them do the same for a blow next to you and for what a gun hits */
const onHit = (item: Item, act: (target: Atom, user: Atom | null, dir: number | null) => void): Power =>
  item instanceof Gun
    ? { projectileHit: (firer, target, angle) => act(target, firer, angle2dir(angle)) }
    : { afterAttack: (_item, target, user, proximity) => void (proximity && act(target, user, directionTo(user, target))) };
function directionTo(from: Atom, to: Atom): number | null {
  const [a, b] = [from.getTurf(), to.getTurf()];
  return a && b ? dirTo(a.x, a.y, b.x, b.y) : null;
}

/** /datum/component/igniter */
const igniter = (item: Item, fireStacks: number) =>
  onHit(item, (target) => {
    if (!(target instanceof Living)) return;
    target.adjustFireStacks(fireStacks);
    target.igniteMob();
  });
/** /datum/component/lifesteal: brute, then burns, then suffocation */
const lifesteal = (item: Item, flatHeal: number) =>
  onHit(item, (target, user) => {
    if (user instanceof Living && target instanceof Living && target.stat !== Stat.Dead) user.healOrderedDamage(flatHeal, ["brute", "burn", "oxy"]);
  });
/** /datum/component/knockback */
const knockback = (item: Item, throwDistance: number, throwAnchored: boolean) =>
  onHit(item, (target, user, dir) => {
    if (!(target instanceof Movable) || dir === null || (target.anchored && !throwAnchored)) return;
    // A shot's doing is nobody's throw
    target.safeThrowAt(getEdgeTargetTurf(target, dir), throwDistance, 1, item instanceof Gun ? null : user);
  });
/** /datum/component/summoning: with a spawn chance of 100 and the default sound and text */
function summoning(item: Item, mobType: string, maxMobs: number, spawnDelay: number): Power {
  const spawned = new Set<Atom>();
  let nextSpawn = 0;
  const onDeath = (killed: Atom) => void spawned.delete(killed);
  world.events.on("mobDeath", onDeath);
  const power = onHit(item, (target, summoner) => {
    if (spawned.size >= maxMobs || nextSpawn > world.time) return;
    nextSpawn = world.time + spawnDelay;
    const T = target.getTurf();
    if (!T) return;
    const L = world.spawn<Mob>(mobType, T);
    // Do not attack our summon boy
    if (L instanceof HostileAnimal && summoner) L.friends.add(summoner);
    spawned.add(L);
    T.playSound("sound/magic/summon_magic.ogg", 50, true);
    T.visibleMessage(`<span class='danger'>${e(L.name)} appears out of nowhere.</span>`);
  });
  return { ...power, remove: () => void world.events.removeListener("mobDeath", onDeath) };
}
/** /datum/component/bane: more damage to one kind of thing, at any distance, on harm intent */
const bane = (kind: string): Power => ({
  afterAttack(item, target, user) {
    if (!(target instanceof Living) || user.intent !== Intent.Harm) return;
    if (kind.startsWith("/datum/species") ? !(target instanceof Human && `${target.species.type}/`.startsWith(`${kind}/`)) : !target.isType(kind)) return;
    target.applyDamage(Math.max(0, item.force), item.damtype as DamageKind, user.zoneSelected);
  },
});
/** /datum/component/shrapnel: what a shot hits sprays another from every tile around it */
const shrapnel = (projectileType: string): Power => ({
  projectileHit(firer, target) {
    const T = target.getTurf();
    if (!T) return;
    for (const dir of [1, 2, 4, 8, 5, 6, 9, 10]) {
      const shootAt = T.getStep(dir);
      if (!shootAt) continue;
      const P = world.spawn<Projectile>(projectileType, T);
      P.range = 2;
      P.preparePixelProjectile(shootAt, target);
      // Don't hit ourself, that would be really annoying, nor what we've already hit
      P.firer = firer;
      P.permutated.add(target);
      P.fire();
    }
  },
});
/** /datum/component/tactical: whoever has it on them looks like the thing itself */
function tactical(item: Item): Power {
  let image: ViewerImage | null = null;
  const unmodify = () => {
    if (image) removeImageForAll(image);
    image = null;
  };
  return {
    equipped(user) {
      unmodify();
      image = addImageForAll({ on: user, override: { icon: item.icon, state: item.iconState, layer: ABOVE_MOB_LAYER, overlays: item.buildOverlays() } });
    },
    dropped: unmodify,
    remove: unmodify,
  };
}

interface FantasyAffix {
  /** The slot this affix takes up */
  placement: number;
  alignment: number;
  weight: number;
  /** For those occasional affixes which only make sense in certain circumstances */
  validate?(item: Item): boolean;
  apply(f: Fantasy, name: string): string;
}

const GOOD_PREFIXES = ["greater", "major", "blessed", "superior", "empowered", "honed", "true", "glorious", "robust"];
const BAD_PREFIXES = ["lesser", "minor", "blighted", "inferior", "enfeebled", "rusted", "unsteady", "tragic", "gimped", "cursed"];
const GOOD_SUFFIXES = ["dexterity", "constitution", "intelligence", "wisdom", "charisma", "the forest", "the hills", "the plains", "the sea", "the sun", "the moon", "the void", "the world", "many secrets", "many tales", "many colors", "rending", "sundering", "the night", "the day"];
const BAD_SUFFIXES = ["draining", "burden", "discomfort", "awkwardness", "poor hygiene", "timidity"];
const SHRAPNEL: Readonly<Record<string, number>> = {
  "/obj/item/projectile/meteor": 1,
  "/obj/item/projectile/energy/nuclear_particle": 1,
  "/obj/item/projectile/beam/pulse": 1,
  "/obj/item/projectile/bullet/honker": 15,
  "/obj/item/projectile/temp": 15,
  "/obj/item/projectile/ion": 15,
  "/obj/item/projectile/magic/door": 15,
  "/obj/item/projectile/magic/locker": 15,
  "/obj/item/projectile/magic/fetch": 15,
  "/obj/item/projectile/beam/emitter": 15,
  "/obj/item/projectile/magic/flying": 15,
  "/obj/item/projectile/energy/net": 15,
  "/obj/item/projectile/bullet/incendiary/c9mm": 15,
  "/obj/item/projectile/temp/hot": 15,
  "/obj/item/projectile/beam/disabler": 15,
};
const HUMAN_SPECIES_MOBS = "/mob/living/carbon/human/species";
const MEGAFAUNA = "/mob/living/simple_animal/hostile/megafauna";
const within = (type: string, base: string) => type === base || type.startsWith(`${base}/`);
const typesOf = (base: string) => [base, ...subtypesOf(base)];
let mobTypes: string[] | null = null;
/** possible_mobtypes: any animal or carbon, but not one that's too broad */
const possibleMobs = () =>
  (mobTypes ??= [...typesOf("/mob/living/simple_animal"), ...typesOf("/mob/living/carbon")].filter((t) => t !== "/mob/living/simple_animal/hostile" && !within(t, HUMAN_SPECIES_MOBS)));
const nameOf = (type: string) => String(initial(type, "name") ?? "");
const isGood = (f: Fantasy) => f.quality > 0 || (f.quality === 0 && prob(50));

const AFFIXES: readonly FantasyAffix[] = [
  { placement: AFFIX_PREFIX, alignment: AFFIX_GOOD | AFFIX_EVIL, weight: (GOOD_PREFIXES.length + BAD_PREFIXES.length) * 10, apply: (f, name) => `${pick(isGood(f) ? GOOD_PREFIXES : BAD_PREFIXES)} ${name}` },
  // Very powerful, no one should have such power
  { placement: AFFIX_PREFIX, alignment: AFFIX_GOOD, weight: 1, apply: (f, name) => (f.powers.push(tactical(f.item)), `tactical ${name}`) },
  { placement: AFFIX_PREFIX, alignment: AFFIX_GOOD, weight: 10, apply: (f, name) => (f.powers.push(igniter(f.item, Math.max(1, Math.min(10, f.quality)))), `pyromantic ${name}`) },
  { placement: AFFIX_PREFIX, alignment: AFFIX_GOOD, weight: 5, apply: (f, name) => (f.powers.push(lifesteal(f.item, f.quality)), `vampiric ${name}`) },
  { placement: AFFIX_SUFFIX, alignment: AFFIX_GOOD | AFFIX_EVIL, weight: (GOOD_SUFFIXES.length + BAD_SUFFIXES.length) * 10, apply: (f, name) => `${name} of ${pick(isGood(f) ? GOOD_SUFFIXES : BAD_SUFFIXES)}` },
  {
    placement: AFFIX_SUFFIX, alignment: AFFIX_GOOD, weight: 10,
    apply(f, name) {
      const type = pick([...possibleMobs(), ...typesOf("/datum/species")]);
      f.powers.push(bane(type));
      return `${name} of ${nameOf(type)} slaying`;
    },
  },
  {
    // The original's list has the species too, but there's nobody in a species to summon
    placement: AFFIX_SUFFIX, alignment: AFFIX_GOOD, weight: 5,
    apply(f, name) {
      const type = pick(possibleMobs().filter((t) => !within(t, MEGAFAUNA)));
      f.powers.push(summoning(f.item, type, Math.max(Math.ceil(f.quality / 2), 1), 300 - 30 * f.quality));
      return `${name} of ${nameOf(type)} summoning`;
    },
  },
  {
    placement: AFFIX_SUFFIX, alignment: AFFIX_GOOD, weight: 10, validate: (item) => item instanceof Gun,
    apply(f, name) {
      const type = pickWeight(SHRAPNEL)!;
      f.powers.push(shrapnel(type));
      return `${name} of ${nameOf(type)} shrapnel`;
    },
  },
  { placement: AFFIX_SUFFIX, alignment: AFFIX_GOOD, weight: 10, apply: (f, name) => (f.powers.push(knockback(f.item, Math.ceil(f.quality / 2), f.quality >= 10)), `${name} of strength`) },
  {
    placement: AFFIX_SUFFIX, alignment: AFFIX_EVIL, weight: 10,
    apply(f, name) {
      addSqueak(f.item, { "sound/items/bikehorn.ogg": 1 }, 50);
      f.powers.push({ remove: () => removeSqueak(f.item) });
      return `${name} of the fool`;
    },
  },
];
const AFFIX_WEIGHTS: Readonly<Record<string, number>> = Object.fromEntries(AFFIXES.map((a, i) => [i, a.weight]));
const QUALITY_WEIGHTS: Readonly<Record<string, number>> = { 15: 1, 14: 2, 13: 2, 12: 2, 11: 3, 10: 3, 9: 3, 8: 4, 7: 4, 6: 4, 5: 5, 4: 5, 3: 5, 2: 6, 1: 6, 0: 6 };

/** randomQuality(): mostly small numbers, half of them negative */
export function randomQuality() {
  const quality = Number(pickWeight(QUALITY_WEIGHTS));
  return prob(50) ? -quality || 0 : quality;
}

/** /datum/component/fantasy: a quality added to the item's force, throwforce and armour, and the affixes */
export class Fantasy {
  quality: number;
  originalName: string;
  affixes: FantasyAffix[] = [];
  /** appliedComponents */
  powers: Power[] = [];

  constructor(readonly item: Item, quality: number | null, private canFail: boolean, private announces: boolean) {
    this.quality = quality || randomQuality();
    this.originalName = item.name;
    this.randomAffixes();
  }

  /** InheritComponent(): more quality for the affixes it has */
  inherit(quality: number, canFail: boolean, announce: boolean) {
    this.unmodify();
    this.quality += quality;
    this.canFail = canFail || this.canFail;
    this.announces = announce || this.announces;
    this.modify();
  }

  private randomAffixes() {
    const alignment = (this.quality >= 0 ? AFFIX_GOOD : 0) | (this.quality <= 0 ? AFFIX_EVIL : 0);
    let usedSlots = 0;
    // We want at least 1 affix applied
    for (let i = 0; i < Math.max(1, Math.abs(this.quality)); i++) {
      const affix = AFFIXES[Number(pickWeight(AFFIX_WEIGHTS))];
      if (affix.placement & usedSlots || !(affix.alignment & alignment) || (affix.validate && !affix.validate(this.item))) continue;
      this.affixes.push(affix);
      usedSlots |= affix.placement;
    }
  }

  private adjust(quality: number) {
    const I = this.item;
    I.force = Math.max(0, I.force + quality);
    I.throwforce = Math.max(0, I.throwforce + quality);
    I.armor = Object.fromEntries(ARMOR_RATINGS.map((r) => [r, (I.armor?.[r] ?? 0) + quality]));
  }

  modify() {
    const I = this.item;
    this.adjust(this.quality);
    let name = this.originalName;
    for (const affix of this.affixes) name = affix.apply(this, name);
    if (this.quality !== 0) name = `${name} ${this.quality > 0 ? "+" : ""}${this.quality}`;
    if (this.canFail && prob((this.quality - 9) * 10)) {
      I.getTurf()?.visibleMessage(`<span class='danger'>${e(I.name)} <span class='inathneq_large'>violently glows blue</span> for a while, then evaporates.</span>`);
      I.burn();
      return;
    }
    if (this.announces) this.announce(name);
    I.name = name;
  }

  unmodify() {
    for (const power of this.powers) power.remove?.();
    this.powers = [];
    this.adjust(-this.quality);
    this.item.name = this.originalName;
  }

  private announce(name: string) {
    const good = this.quality >= 0;
    const glow = good ? "<span class='heavy_brass'>shimmering golden glow</span>" : "<span class='umbra_emphasis'>mottled black glow</span>";
    this.item.getTurf()?.visibleMessage(`<span class='${good ? "notice" : "danger"}'>${e(this.originalName)} is covered by a ${glow} and then transforms into ${e(name)}!</span>`);
  }
}
const fantasies = new WeakMap<Item, Fantasy>();
export const fantasyOf = (item: Item) => fantasies.get(item) ?? null;

/** AddComponent(/datum/component/fantasy): a fresh item gets rolled; one that has it already gains the quality */
export function applyFantasy(item: Item, quality: number | null = null, canFail = false, announce = false) {
  const old = fantasies.get(item);
  if (old) {
    old.inherit(quality ?? 0, canFail, announce);
    return old;
  }
  const f = new Fantasy(item, quality, canFail, announce);
  fantasies.set(item, f);
  f.modify();
  return f;
}

world.events.on("itemAfterAttack", (item: Item, target: Atom, user: Mob, proximity: boolean) => {
  for (const power of fantasies.get(item)?.powers ?? []) power.afterAttack?.(item, target, user, proximity);
});
world.events.on("projectileOnHit", (firedFrom: Atom, firer: Movable | null, target: Atom, angle: number) => {
  if (firedFrom instanceof Item) for (const power of fantasies.get(firedFrom)?.powers ?? []) power.projectileHit?.(firer, target, angle);
});
world.events.on("itemEquipped", (item: Item, user: Mob) => {
  for (const power of fantasies.get(item)?.powers ?? []) power.equipped?.(user);
});
world.events.on("itemUnequipped", (item: Item, user: Mob) => {
  for (const power of fantasies.get(item)?.powers ?? []) power.dropped?.(user);
});
world.events.on("atomDestroyed", (a: Atom) => {
  if (a instanceof Item) for (const power of fantasies.get(a)?.powers ?? []) power.remove?.();
});

/** Item fortification scrolls: apply to an item to make it "better" */
export class UpgradeScroll extends Item {
  override type = "/obj/item/upgradescroll";
  upgradeAmount = 1;
  canBackfire = true;
  uses = 1;
  override afterAttack(target: Atom, _user: Mob, proximity: boolean) {
    if (!proximity || !(target instanceof Item)) return;
    // The first one can't go wrong
    if (fantasyOf(target)) applyFantasy(target, this.upgradeAmount, this.canBackfire, true);
    else applyFantasy(target, this.upgradeAmount, false, this.canBackfire);
    if (--this.uses <= 0) this.qdel();
  }
}
export class UnlimitedUpgradeScroll extends UpgradeScroll {
  override type = "/obj/item/upgradescroll/unlimited";
  override uses = Infinity;
  override canBackfire = false;
}
registerType("/obj/item/upgradescroll", UpgradeScroll);
registerType("/obj/item/upgradescroll/unlimited", UnlimitedUpgradeScroll);
