// RPG loot. Ported from datums/components/fantasy/*.dm and the upgrade scroll in modules/events/wizard/rpgloot.dm.
// An item gets a quality from -15 to +15 that adds to its force, throwforce and armour, and a few affixes:
// a name ("blessed toolbox of the moon +3"), and sometimes a power (knockback, fire, lifesteal, a bane).
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, initial } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { pick, prob } from "../util";

const e = escapeHtml;
const GOOD = 1;
const EVIL = 2;
const PREFIX = 1;
const SUFFIX = 2;

export interface Fantasy {
  quality: number;
  originalName: string;
  /** What the affixes left on the item, undone when the fantasy is removed */
  powers: { knockback?: number; ignite?: number; lifesteal?: number; bane?: string; squeak?: boolean };
}
const fantasies = new WeakMap<Item, Fantasy>();
export const fantasyOf = (i: Item) => fantasies.get(i) ?? null;

interface Affix {
  placement: number;
  alignment: number;
  weight: number;
  validate?(item: Item): boolean;
  apply(f: Fantasy, item: Item, name: string): string;
}
const GOOD_PREFIXES = ["greater", "major", "blessed", "superior", "empowered", "honed", "true", "glorious", "robust"];
const BAD_PREFIXES = ["lesser", "minor", "blighted", "inferior", "enfeebled", "rusted", "unsteady", "tragic", "gimped", "cursed"];
const GOOD_SUFFIXES = ["dexterity", "constitution", "intelligence", "wisdom", "charisma", "the forest", "the hills", "the plains", "the sea", "the sun", "the moon", "the void", "the world", "many secrets", "many tales", "many colors", "rending", "sundering", "the night", "the day"];
const BAD_SUFFIXES = ["draining", "burden", "discomfort", "awkwardness", "poor hygiene", "timidity"];
let baneTypes: string[] | null = null;
const AFFIXES: Affix[] = [
  { placement: PREFIX, alignment: GOOD | EVIL, weight: (GOOD_PREFIXES.length + BAD_PREFIXES.length) * 10, apply: (f, _i, n) => (f.quality > 0 || (f.quality === 0 && prob(50)) ? `${pick(GOOD_PREFIXES)} ${n}` : `${pick(BAD_PREFIXES)} ${n}`) },
  { placement: PREFIX, alignment: GOOD, weight: 10, apply: (f, _i, n) => ((f.powers.ignite = Math.max(1, Math.min(10, f.quality))), `pyromantic ${n}`) },
  { placement: PREFIX, alignment: GOOD, weight: 5, apply: (f, _i, n) => ((f.powers.lifesteal = f.quality), `vampiric ${n}`) },
  { placement: SUFFIX, alignment: GOOD | EVIL, weight: (GOOD_SUFFIXES.length + BAD_SUFFIXES.length) * 10, apply: (f, _i, n) => (f.quality > 0 || (f.quality === 0 && prob(50)) ? `${n} of ${pick(GOOD_SUFFIXES)}` : `${n} of ${pick(BAD_SUFFIXES)}`) },
  { placement: SUFFIX, alignment: GOOD, weight: 10, apply: (f, _i, n) => {
    baneTypes ??= [...subtypesOf("/mob/living/simple_animal"), ...subtypesOf("/mob/living/carbon")].filter((t) => t !== "/mob/living/simple_animal/hostile" && !t.startsWith("/mob/living/carbon/human/species"));
    const t = pick(baneTypes);
    f.powers.bane = t;
    return `${n} of ${String(initial(t, "name") ?? "creature")} slaying`;
  } },
  { placement: SUFFIX, alignment: GOOD, weight: 10, apply: (f, _i, n) => ((f.powers.knockback = Math.ceil(f.quality / 2)), `${n} of strength`) },
  { placement: SUFFIX, alignment: EVIL, weight: 10, apply: (f, _i, n) => ((f.powers.squeak = true), `${n} of the fool`) },
];
function pickWeighted<T extends { weight: number }>(list: T[]): T {
  let r = Math.random() * list.reduce((n, x) => n + x.weight, 0);
  for (const x of list) if ((r -= x.weight) <= 0) return x;
  return list[list.length - 1];
}
/** randomQuality(): mostly small numbers, half of them negative */
export function randomQuality() {
  const table: [number, number][] = [[1, 15], [2, 14], [2, 13], [2, 12], [3, 11], [3, 10], [3, 9], [4, 8], [4, 7], [4, 6], [5, 5], [5, 4], [5, 3], [6, 2], [6, 1], [6, 0]];
  const q = pickWeighted(table.map(([weight, value]) => ({ weight, value }))).value;
  return prob(50) ? -q : q;
}

function modify(item: Item, f: Fantasy, affixes: Affix[], canFail: boolean, announce: boolean) {
  item.force = Math.max(0, item.force + f.quality);
  item.throwforce = Math.max(0, item.throwforce + f.quality);
  if (item.armor) for (const k of Object.keys(item.armor) as (keyof typeof item.armor)[]) item.armor[k] = Math.min(100, (item.armor[k] ?? 0) + f.quality);
  let name = f.originalName;
  for (const a of affixes) name = a.apply(f, item, name);
  if (f.quality !== 0) name = `${name} ${f.quality > 0 ? "+" : ""}${f.quality}`;
  // Pushing your luck past +9 can destroy the thing
  if (canFail && prob((f.quality - 9) * 10)) {
    item.getTurf()?.visibleMessage(`<span class='danger'>${e(item.name)} <span class='inathneq_large'>violently glows blue</span> for a while, then evaporates.</span>`);
    item.qdel();
    return false;
  }
  if (announce) {
    const good = f.quality >= 0;
    item.getTurf()?.visibleMessage(`${good ? "<span class='notice'>" : "<span class='danger'>"}${e(f.originalName)} is covered by a ${good ? "<span class='heavy_brass'>shimmering golden glow</span>" : "<span class='umbra_emphasis'>mottled black glow</span>"} and then transforms into ${e(name)}!</span>`);
  }
  item.name = name;
  return true;
}
function unmodify(item: Item, f: Fantasy) {
  item.force = Math.max(0, item.force - f.quality);
  item.throwforce = Math.max(0, item.throwforce - f.quality);
  if (item.armor) for (const k of Object.keys(item.armor) as (keyof typeof item.armor)[]) item.armor[k] = (item.armor[k] ?? 0) - f.quality;
  item.name = f.originalName;
  f.powers = {};
}
/** AddComponent(/datum/component/fantasy): a fresh item gets rolled; one that has it already gains the quality */
export function applyFantasy(item: Item, quality?: number, canFail = false, announce = false) {
  const old = fantasies.get(item);
  if (old) unmodify(item, old);
  const f: Fantasy = old ?? { quality: 0, originalName: item.name, powers: {} };
  f.quality = old ? f.quality + (quality ?? randomQuality()) : quality ?? randomQuality();
  const alignment = (f.quality >= 0 ? GOOD : 0) | (f.quality <= 0 ? EVIL : 0);
  const affixes: Affix[] = [];
  let used = 0;
  for (let i = 0; i < Math.max(1, Math.abs(f.quality)); i++) {
    const a = pickWeighted(AFFIXES);
    if (a.placement & used || !(a.alignment & alignment) || (a.validate && !a.validate(item))) continue;
    affixes.push(a);
    used |= a.placement;
  }
  fantasies.set(item, f);
  if (!modify(item, f, affixes, canFail, announce)) fantasies.delete(item);
  return f;
}

// The powers, on a hit
world.events.on("meleeHit", (target: Atom, item: Item, user: Mob) => {
  const f = fantasies.get(item);
  if (!f || !(target instanceof Living)) return;
  const p = f.powers;
  if (p.ignite) {
    target.adjustFireStacks(p.ignite);
    target.igniteMob();
  }
  if (p.lifesteal && user instanceof Living && target.stat !== 3) {
    user.adjustBruteLoss(-p.lifesteal, false);
    user.adjustFireLoss(-p.lifesteal, false);
    user.updateHealth();
  }
  if (p.bane && target.isType(p.bane)) target.applyDamage(item.force * 0.5, "brute");
  if (p.knockback && !target.anchored) {
    const dx = Math.sign(target.x - user.x);
    const dy = Math.sign(target.y - user.y);
    const dest = world.turfAt(target.x + dx * p.knockback, target.y + dy * p.knockback, target.z);
    if (dest) target.throwAt(dest, p.knockback, 1, user);
  }
  if (p.squeak) item.playSound("sound/items/bikehorn.ogg", 50, true);
});

/** Item fortification scrolls: apply to an item to make it "better" */
export class UpgradeScroll extends Item {
  override type = "/obj/item/upgradescroll";
  upgradeAmount = 1;
  canBackfire = true;
  uses = 1;
  override afterAttack(target: Atom, _user: Mob, proximity: boolean) {
    if (!proximity || !(target instanceof Item)) return;
    applyFantasy(target, this.upgradeAmount, this.canBackfire, true);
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
